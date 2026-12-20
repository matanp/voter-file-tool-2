import type { Readable } from "node:stream";
import yauzl from "yauzl";

export interface ZipTextEntry {
  /** The entry's name inside the zip. */
  name: string;
  /** Uncompressed size in bytes, from the zip directory. */
  size: number;
  /** The entry's bytes, inflated as they stream. Nothing is written to disk. */
  stream: Readable;
  /** Closes the zip file. Call once the stream is done with. */
  close: () => void;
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
    const stream = await new Promise<Readable>((resolve, reject) =>
      zip.openReadStream(entry, (err, s) => (err ? reject(err) : resolve(s))),
    );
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
