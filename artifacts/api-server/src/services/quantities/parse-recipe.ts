/**
 * Rule-based recipe parser: free text → servings + one ParsedLine per ingredient.
 *
 * Accepts one ingredient per line, or a single comma-separated line (what
 * /analyze-recipe takes). In the comma form, a piece like "minced" after
 * "2 cloves garlic" is preparation, not a new ingredient.
 */
import { isPrepWord, parseIngredientLine, type ParsedLine } from "./parse-line";
import { parseQuantity } from "./parse-quantity";

export interface ParsedRecipe {
  servings: number | null;
  ingredients: ParsedLine[];
  /** Lines that were read as headings or notes, not ingredients. */
  skipped: string[];
}

const SERVINGS_PATTERNS = [
  /\b(?:serves|servings?|yields?|makes|portions?)\s*[:\-]?\s*(\d+)/i,
  /\b(\d+)\s*(?:servings|portions|people|persons)\b/i,
];
const HEADING = /^(?:ingredients?|for the [^:]+|method|directions|instructions|steps?)\s*:?\s*$|:\s*$/i;

export function parseServings(line: string): number | null {
  for (const re of SERVINGS_PATTERNS) {
    const m = line.match(re);
    if (m) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > 0 && n <= 100) return n;
    }
  }
  return null;
}

/** Split a one-line, comma-separated recipe into ingredient pieces. */
export function splitCommaList(text: string): string[] {
  const pieces = text.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const piece of pieces) {
    const firstWord = piece.split(/\s+/)[0] ?? "";
    const continuation =
      out.length > 0 && !parseQuantity(piece) && (isPrepWord(firstWord) || /^(to taste|at room temperature|room temperature)/i.test(piece));
    if (continuation) out[out.length - 1] += `, ${piece}`;
    else out.push(piece);
  }
  return out;
}

export function parseRecipeText(text: string): ParsedRecipe {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let servings: number | null = null;
  const skipped: string[] = [];
  const pieces: string[] = [];

  for (const line of lines) {
    const s = parseServings(line);
    if (s !== null && servings === null) {
      servings = s;
      // A line that is only "Serves 4" holds no ingredient.
      if (/^\W*(?:serves|servings?|yields?|makes|portions?)\b/i.test(line) || /^\d+\s*(?:servings|portions|people)\b/i.test(line)) {
        skipped.push(line);
        continue;
      }
    }
    if (HEADING.test(line)) {
      skipped.push(line);
      continue;
    }
    pieces.push(line);
  }

  const items = pieces.length === 1 ? splitCommaList(pieces[0]) : pieces;
  const ingredients: ParsedLine[] = [];
  for (const item of items) {
    const parsed = parseIngredientLine(item);
    if (parsed) ingredients.push(parsed);
    else skipped.push(item);
  }
  return { servings, ingredients, skipped };
}
