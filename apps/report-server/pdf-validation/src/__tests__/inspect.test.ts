import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NAMED_COLORS } from '../image';
import { inspectItem } from '../inspect';

jest.mock('child_process', () => ({ spawnSync: jest.fn() }));

const WIDTH = 100;
const HEIGHT = 40;
type Color = readonly [number, number, number];

/** A one-colour page as pdftoppm writes it, with one pixel painted red if asked. */
function ppm(color: Color, redPixel?: { x: number; y: number }): Buffer {
  const pixels = Buffer.alloc(WIDTH * HEIGHT * 3);
  for (let i = 0; i < pixels.length; i++) pixels[i] = color[i % 3]!;
  if (redPixel) pixels.set([255, 0, 0], (redPixel.y * WIDTH + redPixel.x) * 3);
  return Buffer.concat([Buffer.from(`P6\n${WIDTH} ${HEIGHT}\n255\n`), pixels]);
}

/** Stands in for Poppler: two pages, where only page 2 of the reference differs. */
function poppler(cmd: string, args: string[]) {
  const ok = (out = '') => ({ status: 0, stdout: Buffer.from(out), stderr: Buffer.from('') });
  const file = args.find((a) => a.endsWith('.pdf'))!;
  if (file.endsWith('broken.pdf')) return { status: 1, stdout: Buffer.from(''), stderr: Buffer.from('no trailer') };
  if (cmd === 'pdfinfo') return ok(args.includes('-l') ? 'Page    1 size: 792 x 612 pts\nPage    2 size: 792 x 612 pts\n' : 'Pages:          2\n');
  if (cmd === 'pdffonts') return ok('name type\n---- ----\nABCDEF+LiberationSans CID TrueType Identity-H yes yes yes 5 0\n');
  if (cmd === 'pdftoppm') {
    const redPixel = file.endsWith('reference.pdf') && args.includes('2') ? { x: 7, y: 3 } : undefined;
    fs.writeFileSync(`${args.at(-1)!}.ppm`, ppm(NAMED_COLORS.green, redPixel));
    return ok();
  }
  if (args.includes('-bbox')) return ok('<word xMin="20.0" yMin="4.0" xMax="30.0" yMax="8.0">Won</word>');
  return ok('First page\fSecond page\f');
}

describe('inspectItem', () => {
  let dir: string;
  const pdf = (name: string) => path.join(dir, name);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-inspect-test-'));
    for (const name of ['candidate.pdf', 'reference.pdf', 'broken.pdf']) fs.writeFileSync(pdf(name), '');
    jest.mocked(spawnSync).mockImplementation(poppler as never);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const inspect = (candidate: string, reference: string | null) =>
    inspectItem({ id: 'x', pdf: pdf(candidate), reference: reference && pdf(reference), colorWords: ['Won'], outDir: path.join(dir, 'out') });

  it('rasterizes each page, compares it with the reference and samples colours', () => {
    const result = inspect('candidate.pdf', 'reference.pdf');

    expect(result.candidate).toEqual({
      readable: true,
      pages: 2,
      pageSizes: [{ widthPt: 792, heightPt: 612 }, { widthPt: 792, heightPt: 612 }],
      fonts: [{ name: 'ABCDEF+LiberationSans', type: 'CID TrueType', embedded: true }],
      normalizedPages: ['First page', 'Second page'],
      normalizedRawOrderPages: ['First page', 'Second page'],
    });
    expect(result.pages).toEqual([
      { page: 1, png: 'pages/page-001.png', diff: expect.objectContaining({ changedPixels: 0, png: null }) },
      { page: 2, png: 'pages/page-002.png', diff: expect.objectContaining({ changedPixels: 1, bbox: { x0: 7, y0: 3, x1: 7, y1: 3 }, png: 'diff/page-002.png' }) },
    ]);
    expect(result.colorSamples.map((s) => [s.page, s.rgb, s.color])).toEqual([
      [1, [...NAMED_COLORS.green], 'green'],
      [2, [...NAMED_COLORS.green], 'green'],
    ]);
    expect(fs.readdirSync(path.join(dir, 'out')).sort()).toEqual(['diff', 'pages', 'text']);
  });

  it.each([
    ['broken.pdf', 'pdfinfo failed: no trailer'],
    ['absent.pdf', 'missing: '],
  ])('reports %s as unreadable, with every other fact empty', (name, error) => {
    const { candidate, pages } = inspect(name, null);
    expect(candidate).toEqual({
      readable: false,
      error: expect.stringContaining(error),
      pages: 0,
      pageSizes: [],
      fonts: [],
      normalizedPages: [],
      normalizedRawOrderPages: [],
    });
    expect(pages).toEqual([]);
  });
});
