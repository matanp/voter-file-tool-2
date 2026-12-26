/**
 * How the searchable dropdowns match what someone types against a label:
 * - each typed word starts a different word of the label, in any order, and
 *   labels that start with a typed word come first;
 * - each typed number starts a different number of the label, whole numbers
 *   first, so "5" lists ED 5 before ED 50. A district's leading zeros may be
 *   left out: "4" finds "04";
 * - "ld" or "ed" (or "l" or "e") just before a number says which number it is;
 *   bare numbers prefer the label's own order (LD, then ED);
 * - in a list of bare numbers, such as districts, "ld" and "ed" are ignored;
 * - nothing matches inside a word, and there is no typo correction.
 */

interface Token {
  text: string;
  isNumber: boolean;
  /** "LD" or "ED", when one comes just before this number. */
  unit?: string;
  /** This word is itself the "LD" or "ED" before a number. */
  isUnit?: boolean;
  start: number;
  end: number;
}

const UNITS = new Set(["LD", "ED"]);
/** "LD" or "ED", or the start of one. */
const UNIT_STARTS = new Set(["L", "E", "LD", "ED"]);
const APOSTROPHE = /['’]/;
const normal = (s: string) => s.toUpperCase().replace(/['’]/g, "");

function tokens(text: string): Token[] {
  const found: Token[] = [...text.matchAll(/\d+|\p{L}(?:\p{L}|['’])*/gu)].map(
    (m) => ({
      text: normal(m[0]),
      isNumber: /\d/.test(m[0]),
      start: m.index,
      end: m.index + m[0].length,
    }),
  );
  found.forEach((t, i) => {
    const next = found[i + 1];
    if (!t.isNumber && UNITS.has(t.text) && next?.isNumber) {
      t.isUnit = true;
      next.unit = t.text;
    }
  });
  return found;
}

/** Tokens of a search, where "l17 e5" also means LD 17, ED 5. */
function typedTokens(text: string): Token[] {
  const found = tokens(text);
  found.forEach((t, i) => {
    const next = found[i + 1];
    if ((t.text === "L" || t.text === "E") && next?.isNumber) {
      t.isUnit = true;
      next.unit = `${t.text}D`;
    }
  });
  return found;
}

/** A part of a label to show in bold: [start, end) in label characters. */
export type MatchRange = [start: number, end: number];

interface Match {
  /** Lower is better. */
  cost: number;
  ranges: MatchRange[];
}

function matchTokens(
  query: Token[],
  label: Token[],
  raw: string,
): Match | null {
  /** How many leading zeros of a district number the typed one leaves out. */
  const zerosSkipped = (q: Token, l: Token) =>
    l.isNumber && (isBareNumber || l.unit) && !q.text.startsWith("0")
      ? /^0*(?=\d)/.exec(l.text)![0].length
      : 0;
  const startsWith = (l: Token, q: Token) =>
    l.text.startsWith(q.text, zerosSkipped(q, l));
  const isBareNumber = label.length > 0 && label.every((l) => l.isNumber);
  const typed = query.filter(
    (t) => !t.isUnit && !(isBareNumber && UNIT_STARTS.has(t.text)),
  );
  // A typed token that starts no word of the label rules it out, before the
  // search through pairings, which grows fast with repeated letters.
  const fits = (q: Token, l: Token) =>
    l.isNumber === q.isNumber &&
    (l.isUnit ? l.text === q.text : startsWith(l, q));
  if (!typed.every((q) => label.some((l) => fits(q, l)))) return null;
  let best: { cost: number; used: number[] } | null = null;
  const used: number[] = [];
  // The number a lone typed number most likely means: the LD, where there is one.
  const withUnit = label.findIndex((l) => l.unit);
  const leads = withUnit >= 0 ? withUnit : label.findIndex((l) => l.isNumber);

  const walk = (i: number, cost: number) => {
    if (best && cost >= best.cost) return;
    if (i === typed.length) {
      const typesWords = typed.some((t) => !t.isNumber);
      const total = cost + (typesWords && !used.includes(0) ? 10 : 0);
      if (!best || total < best.cost) best = { cost: total, used: [...used] };
      return;
    }
    const q = typed[i]!;
    label.forEach((l, at) => {
      if (used.includes(at) || l.isNumber !== q.isNumber) return;
      let add = 0;
      if (l.isUnit) {
        // A typed "ld" with no number yet, on its way to "ld 17", matches the label's own "LD", last.
        if (l.text !== q.text) return;
        add = 1000;
      } else if (!startsWith(l, q)) return;
      if (q.isNumber) {
        if (q.unit && !isBareNumber && q.unit !== l.unit) return;
        if (l.text.slice(zerosSkipped(q, l)) !== q.text) add += 100;
        const earlier = used.filter((_, n) => typed[n]!.isNumber);
        if (earlier.length) {
          if (earlier[earlier.length - 1]! > at) add += 1;
        } else if (at !== leads) add += l.unit ? 1 : 2;
      }
      used.push(at);
      walk(i + 1, cost + add);
      used.pop();
    });
  };
  walk(0, 0);

  const found = best as { cost: number; used: number[] } | null;
  if (!found) return null;
  const ranges = found.used.map((at, n): MatchRange => {
    const l = label[at]!;
    // Step over apostrophes, which people leave out when they type.
    let end = l.start;
    const q = typed[n]!;
    for (
      let left = q.text.length + zerosSkipped(q, l);
      left > 0 && end < l.end;
      end++
    )
      if (!APOSTROPHE.test(raw[end]!)) left--;
    return [l.unit ? label[at - 1]!.start : l.start, end];
  });
  return { cost: found.cost, ranges: ranges.sort((a, b) => a[0] - b[0]) };
}

const labelCache = new Map<string, Token[]>();
const labelTokens = (label: string) => {
  let t = labelCache.get(label);
  if (!t) {
    // Lists come and go with the pages; the cache only spares re-reading labels between keystrokes.
    if (labelCache.size > 20000) labelCache.clear();
    labelCache.set(label, (t = tokens(label)));
  }
  return t;
};

/**
 * The items that match `text`, best first, each with the parts of its label to
 * show in bold. An empty search returns every item, in order.
 */
export function searchLabels<T>(
  items: readonly T[],
  text: string,
  labelOf: (item: T) => string,
): { item: T; ranges: MatchRange[] }[] {
  const query = typedTokens(text);
  if (!query.length) return items.map((item) => ({ item, ranges: [] }));
  const run = (q: Token[]) =>
    items
      .flatMap((item, index) => {
        const label = labelOf(item);
        const m = matchTokens(q, labelTokens(label), label);
        return m ? [{ item, index, ...m }] : [];
      })
      .sort((a, b) => a.cost - b.cost || a.index - b.index);
  let found = run(query);
  // "roc l" is on its way to "roc ld 17": a lone "l" or "e" doesn't empty a list of districts.
  if (!found.length) {
    const rest = query.filter(
      (t) => t.isUnit === true || (t.text !== "L" && t.text !== "E"),
    );
    if (rest.length < query.length)
      found = run(rest).filter((r) =>
        labelTokens(labelOf(r.item)).some((t) => t.isUnit),
      );
  }
  return found.map(({ item, ranges }) => ({ item, ranges }));
}
