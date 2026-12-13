/**
 * Reads the amount at the start of a recipe line: "2", "1.5", "1/2", "1 1/2", "1-1/2",
 * "1½", "½", ranges ("2-3", "2 to 3") and a few words ("a", "one", "half", "dozen").
 */

const UNICODE_FRACTIONS: Record<string, number> = {
  "½": 1 / 2, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 1 / 4, "¾": 3 / 4,
  "⅕": 1 / 5, "⅖": 2 / 5, "⅗": 3 / 5, "⅘": 4 / 5, "⅙": 1 / 6, "⅚": 5 / 6,
  "⅛": 1 / 8, "⅜": 3 / 8, "⅝": 5 / 8, "⅞": 7 / 8,
};
const UF = Object.keys(UNICODE_FRACTIONS).join("");

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, half: 0.5, dozen: 12, "a dozen": 12, "half a": 0.5,
};
const WORD_KEYS = Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length);

export interface Quantity {
  /** The amount, or the low end of a range. */
  value: number;
  /** The high end when the line gives a range ("2-3 cups"). */
  max?: number;
  /** Characters of the input that the amount used. */
  length: number;
}

// Tried in order; the first that matches at the start wins.
const AMOUNT_PATTERNS: { re: RegExp; value: (m: RegExpMatchArray) => number }[] = [
  // Mixed number: "1 1/2", "1-1/2" (the fraction must be proper, so "2-3/4" is 2¾ but
  // "1/2-1" below is a range).
  { re: /^(\d+)(?:\s+|-)(\d+)\s*[/⁄]\s*(\d+)/, value: (m) => mixed(m[1], m[2], m[3]) },
  { re: new RegExp(`^(\\d+)\\s*([${UF}])`), value: (m) => Number(m[1]) + UNICODE_FRACTIONS[m[2]] },
  { re: /^(\d+)\s*[/⁄]\s*(\d+)/, value: (m) => Number(m[1]) / Number(m[2]) },
  { re: new RegExp(`^([${UF}])`), value: (m) => UNICODE_FRACTIONS[m[1]] },
  { re: /^(\d+(?:\.\d+)?|\.\d+)/, value: (m) => Number(m[1]) },
];

function mixed(whole: string, num: string, den: string): number {
  const n = Number(num);
  const d = Number(den);
  // "1-3/2" is not a mixed number; read just the whole part and let the caller stop there.
  return n < d ? Number(whole) + n / d : Number.NaN;
}

function readAmount(text: string): { value: number; length: number } | null {
  for (const { re, value } of AMOUNT_PATTERNS) {
    const m = text.match(re);
    if (!m) continue;
    const v = value(m);
    if (Number.isFinite(v) && v > 0) return { value: v, length: m[0].length };
  }
  return null;
}

function readWord(text: string): { value: number; length: number } | null {
  const lower = text.toLowerCase();
  for (const word of WORD_KEYS) {
    if (lower.startsWith(word) && !/[a-z]/.test(lower[word.length] ?? "")) {
      return { value: NUMBER_WORDS[word], length: word.length };
    }
  }
  return null;
}

export function parseQuantity(text: string): Quantity | null {
  const first = readAmount(text);
  if (!first) {
    const word = readWord(text);
    return word ? { value: word.value, length: word.length } : null;
  }
  const rest = text.slice(first.length);
  const range = rest.match(/^\s*(?:-|–|—|to)\s*/i);
  if (range) {
    const second = readAmount(rest.slice(range[0].length));
    if (second && second.value > first.value) {
      return { value: first.value, max: second.value, length: first.length + range[0].length + second.length };
    }
  }
  return { value: first.value, length: first.length };
}
