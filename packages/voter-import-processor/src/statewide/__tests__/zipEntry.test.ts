import { createWriteStream, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { finished } from "node:stream/promises";
import yazl from "yazl";
import { connectionTarget, snapshotFromFileName } from "../cli";
import { DamagedZipError, openZipTextEntry } from "../zipEntry";

describe("openZipTextEntry", () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "statewide-zip-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const writeZip = async (name: string, entries: Record<string, Buffer>, compress = true) => {
    const zip = new yazl.ZipFile();
    for (const [entryName, data] of Object.entries(entries)) {
      zip.addBuffer(data, entryName, { compress });
    }
    zip.end();
    const path = join(dir, name);
    await finished(zip.outputStream.pipe(createWriteStream(path)));
    return path;
  };

  it("streams the one .txt entry and skips the layout PDF", async () => {
    // Synthetic bytes, including a Latin-1 byte that isn't valid UTF-8.
    const bytes = Buffer.from('"\u00c9TUDE","PAT"\r\n"SAMPLE","LEE"\r\n', "latin1");
    const path = await writeZip("AllNYSVoters_20250630.zip", {
      "FOIL_VOTER_LIST_LAYOUT.pdf": Buffer.from("%PDF-synthetic"),
      "AllNYSVoters_20250630.txt": bytes,
    });
    const entry = await openZipTextEntry(path);
    const chunks: Buffer[] = [];
    for await (const chunk of entry.stream) chunks.push(chunk as Buffer);
    entry.close();
    expect(entry.name).toBe("AllNYSVoters_20250630.txt");
    expect(entry.size).toBe(bytes.length);
    expect(Buffer.concat(chunks).equals(bytes)).toBe(true);
  });

  it("fails at the end when the bytes don't match the zip's checksum", async () => {
    // Stored, not deflated, so one changed byte keeps the size right and inflates without error.
    const path = await writeZip("damaged.zip", { "a.txt": Buffer.from('"SAMPLE"\r\n') }, false);
    const zip = readFileSync(path);
    zip[zip.indexOf("SAMPLE")] = "T".charCodeAt(0);
    writeFileSync(path, zip);

    const entry = await openZipTextEntry(path);
    await expect(entry.stream.toArray()).rejects.toBeInstanceOf(DamagedZipError);
    entry.close();
  });

  it("keeps an error from before the stream is read for whoever reads it", async () => {
    const path = await writeZip("bad-start.zip", { "a.txt": Buffer.from('"SAMPLE"\r\n') });
    const zip = readFileSync(path);
    // The entry's data follows its 30-byte header and its name; 0xff is no valid deflate block.
    zip[30 + "a.txt".length] = 0xff;
    writeFileSync(path, zip);

    const entry = await openZipTextEntry(path);
    await new Promise((resolve) => entry.stream.once("close", resolve));
    await expect(entry.stream.toArray()).rejects.toThrow(/invalid block type/);
    entry.close();
  });

  it("refuses a zip without exactly one .txt entry", async () => {
    const two = await writeZip("two.zip", { "a.txt": Buffer.from("x"), "b.txt": Buffer.from("y") });
    await expect(openZipTextEntry(two)).rejects.toThrow(/found 2/);
    const none = await writeZip("none.zip", { "a.pdf": Buffer.from("x") });
    await expect(openZipTextEntry(none)).rejects.toThrow(/found 0/);
  });
});

describe("snapshotFromFileName", () => {
  it("reads the date from an AllNYSVoters_YYYYMMDD name", () => {
    expect(snapshotFromFileName("AllNYSVoters_20250630.zip")).toBe("2025-06-30");
    expect(snapshotFromFileName("voters.zip")).toBeUndefined();
  });
});

describe("connectionTarget", () => {
  it("treats localhost and sockets as local", () => {
    expect(connectionTarget("postgresql://u:p@localhost:5432/db").local).toBe(true);
    expect(connectionTarget("postgresql://u:p@127.0.0.1/db").local).toBe(true);
    expect(connectionTarget("postgresql:///db?host=/var/run/postgresql").local).toBe(true);
  });

  it("sees a remote host even when a query parameter supplies it", () => {
    expect(connectionTarget("postgresql://u:p@db.example.com/db").local).toBe(false);
    expect(connectionTarget("postgresql://u:p@localhost/db?host=db.example.com").local).toBe(false);
    expect(connectionTarget("postgresql://u:p@localhost/db?hostaddr=10.1.2.3").local).toBe(false);
  });

  it("flags a pooled Neon host", () => {
    expect(connectionTarget("postgresql://u:p@ep-x-123-pooler.us-east-2.aws.neon.tech/db").pooled).toBe(true);
    expect(connectionTarget("postgresql://u:p@ep-x-123.us-east-2.aws.neon.tech/db").pooled).toBe(false);
  });

  it("names the target without the credentials", () => {
    expect(connectionTarget("postgresql://u:secret@localhost/db").host).toBe("localhost/db");
  });
});
