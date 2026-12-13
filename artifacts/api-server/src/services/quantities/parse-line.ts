/**
 * Rule-based parser for one recipe line:
 *   "2 cloves garlic, minced"        → 2 clove garlic (minced)
 *   "1 (14 oz) can diced tomatoes"   → 1 can tomatoes, package 14 oz (diced)
 *   "1 large onion, finely chopped"  → 1 large onion (finely chopped)
 *   "salt to taste"                  → salt, no amount
 * It is the fallback when the LLM parser is off or fails, and the test oracle for
 * simple lines.
 */
import { parseQuantity } from "./parse-quantity";
import { matchUnit, unitInfo } from "./units";

export const SIZES = ["extra large", "extra-large", "jumbo", "large", "medium", "small"] as const;

export interface ParsedLine {
  raw: string;
  ingredient: string;
  quantity: number | null;
  /** High end of a range ("2-3 cups"). */
  quantityMax?: number;
  /** A unit key from units.ts, or null ("2 eggs", "salt to taste"). */
  unit: string | null;
  size?: string;
  preparation: string | null;
  /** Weight of one package when the line gives it: "1 (14 oz) can" → 14 oz. */
  packageSize?: { quantity: number; unit: string };
}

/** Words that describe how an ingredient is prepared, not which ingredient it is. */
const PREP_WORDS = new Set([
  "chopped", "minced", "diced", "sliced", "grated", "shredded", "crushed", "melted", "softened",
  "beaten", "peeled", "cubed", "julienned", "mashed", "sifted", "packed", "heaping", "heaped",
  "level", "rinsed", "drained", "halved", "quartered", "trimmed", "deseeded", "seeded", "zested",
  "juiced", "finely", "roughly", "coarsely", "thinly", "freshly", "lightly", "firmly", "loosely",
  "divided", "optional", "unpacked", "torn", "cut", "split",
]);
const TRAILING_NOTES = /\b(to taste|as needed|as required|for garnish|for serving|optional|or more)\b.*$/i;

export function isPrepWord(word: string): boolean {
  return PREP_WORDS.has(word.toLowerCase());
}

function stripBullet(line: string): string {
  return line.replace(/^\s*(?:[-*•·▪]|\d+[.)](?=\s))\s*/, "");
}

export function parseIngredientLine(rawLine: string): ParsedLine | null {
  const raw = rawLine.trim();
  let text = stripBullet(raw).trim();
  if (!text) return null;

  const result: ParsedLine = { raw, ingredient: "", quantity: null, unit: null, preparation: null };
  const prep: string[] = [];

  const qty = parseQuantity(text);
  if (qty) {
    result.quantity = qty.value;
    if (qty.max !== undefined) result.quantityMax = qty.max;
    text = text.slice(qty.length).trim();
  }

  // "1 (14 oz) can": the bracket gives the weight of one can.
  const pkg = text.match(/^\(([^)]*)\)\s*/);
  if (pkg) {
    const inner = pkg[1].replace(/-/g, " ").trim();
    const pq = parseQuantity(inner);
    const pu = pq ? matchUnit(inner.slice(pq.length).trim()) : null;
    if (pq && pu && unitInfo(pu.unit)?.kind === "mass") {
      result.packageSize = { quantity: pq.value, unit: pu.unit };
    } else {
      prep.push(pkg[1].trim());
    }
    text = text.slice(pkg[0].length);
  }

  const size = SIZES.find((s) => text.toLowerCase().startsWith(s) && !/[a-z]/i.test(text[s.length] ?? ""));
  if (size) {
    result.size = size.replace("-", " ");
    text = text.slice(size.length).replace(/^-?sized\b/i, "").trim();
  }

  const unit = matchUnit(text);
  if (unit) {
    result.unit = unit.unit;
    text = text.slice(unit.length).trim().replace(/^of\s+/i, "");
  }

  // Everything after the first comma, and anything in brackets, is preparation.
  text = text.replace(/\(([^)]*)\)/g, (_m, inner: string) => {
    prep.push(inner.trim());
    return " ";
  });
  const comma = text.indexOf(",");
  if (comma >= 0) {
    prep.push(text.slice(comma + 1).trim());
    text = text.slice(0, comma);
  }
  const trailing = text.match(TRAILING_NOTES);
  if (trailing) {
    prep.push(trailing[0].trim());
    text = text.slice(0, trailing.index);
  }

  // Leading prep words: "finely chopped onion" → onion (finely chopped).
  const words = text.trim().split(/\s+/).filter(Boolean);
  const leading: string[] = [];
  while (words.length > 1 && isPrepWord(words[0].replace(/,$/, ""))) leading.push(words.shift()!);
  if (leading.length) prep.unshift(leading.join(" "));

  result.ingredient = words.join(" ").replace(/\s+/g, " ").trim();
  const preparation = prep.filter(Boolean).join(", ");
  result.preparation = preparation || null;
  return result.ingredient ? result : null;
}
