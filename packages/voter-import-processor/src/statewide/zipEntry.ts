import { Transform, pipeline, type Readable } from "node:stream";
import { crc32 } from "node:zlib";
import yauzl from "yauzl";

export interface ZipTextEntry {
  /** The entry's name inside the zip. */
  name: string;
  /** Uncompressed size in bytes, from the zip directory. */
  size: number;
  /**
   * The entry's bytes, inflated as they stream. Nothing is written to disk. Fails instead of
   * ending if the bytes don't match the zip's checksum, so use nothing until it has ended.
   */
  stream: Readable;
  /** Closes the zip file. Call once the stream is done with. */
  close: () => void;
}

/** The entry's bytes don't match the CRC32 in the zip directory. */
export class DamagedZipError extends Error {}

/** Passes bytes through, and fails at the end if their CRC32 isn't `expected`. */
function checkCrc32(expected: number): Transform {
  let actual = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      actual = crc32(chunk, actual);
      callback(null, chunk);
    },
    flush(callback) {
      callback(
        actual === expected
          ? null
          : new DamagedZipError("The zip is damaged: its .txt entry fails the CRC32 check"),
      );
    },
  });
}

/**
 * Opens the one `.txt` entry of a zip for streaming. The statewide FOIL zip holds the voter
 * file and a layout PDF; more or fewer than one `.txt` entry is an error.
 */
export async function openZipTextEntry(zipPath: string): Promise<ZipTextEntry> {
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) =>
    yauzl.open(zipPath, { lazyEntries: true, autoClose: false }, (err, file) =>
      err ? reject(err) : resolve(file),
    ),
  );
  try {
    const entries = await new Promise<yauzl.Entry[]>((resolve, reject) => {
      const found: yauzl.Entry[] = [];
      zip.on("entry", (entry: yauzl.Entry) => {
        if (/\.txt$/i.test(entry.fileName) && !entry.fileName.endsWith("/")) found.push(entry);
        zip.readEntry();
      });
      zip.once("end", () => resolve(found));
      zip.once("error", reject);
      zip.readEntry();
    });
    if (entries.length !== 1) {
      throw new Error(`Expected one .txt entry in the zip, found ${entries.length}`);
    }
    const [entry] = entries;
    const inflated = await new Promise<Readable>((resolve, reject) =>
      zip.openReadStream(entry, (err, s) => (err ? reject(err) : resolve(s))),
    );
    // yauzl checks the size but not the checksum, and a damaged file can still parse as CSV.
    // Reading starts here, so an error can come before the caller is listening: pipeline's own
    // listener keeps it from crashing Node, and whoever reads the stream still gets it.
    const stream = pipeline(inflated, checkCrc32(entry.crc32), () => {});
    return {
      name: entry.fileName,
      size: entry.uncompressedSize,
      stream,
      close: () => zip.close(),
    };
  } catch (error) {
    zip.close();
    throw error;
  }
}
