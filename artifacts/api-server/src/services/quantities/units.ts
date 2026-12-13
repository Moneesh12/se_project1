/**
 * Units a recipe can use, and the exact factors between them.
 *
 * Mass and volume factors are definitions (1 lb = 453.59237 g, 1 US cup = 236.588 ml),
 * not estimates. Count units ("clove", "piece") have no fixed weight: their grams come
 * from USDA portion data or a reviewed table (see to-grams.ts).
 */

export type UnitKind = "mass" | "volume" | "count" | "vague";

export interface UnitInfo {
  unit: string;
  kind: UnitKind;
  /** grams per 1 unit (mass) or millilitres per 1 unit (volume). */
  factor?: number;
}

// US customary volumes, because USDA's household measures ("1 cup = 244 g") use them.
// A metric cup (250 ml) is 5.7% bigger: see docs/decisions/0002-gram-conversion-sources.md.
const ML_PER_US_CUP = 236.5882365;

export const UNITS: Record<string, UnitInfo> = {
  g: { unit: "g", kind: "mass", factor: 1 },
  kg: { unit: "kg", kind: "mass", factor: 1000 },
  mg: { unit: "mg", kind: "mass", factor: 0.001 },
  oz: { unit: "oz", kind: "mass", factor: 28.349523125 },
  lb: { unit: "lb", kind: "mass", factor: 453.59237 },

  ml: { unit: "ml", kind: "volume", factor: 1 },
  l: { unit: "l", kind: "volume", factor: 1000 },
  tsp: { unit: "tsp", kind: "volume", factor: ML_PER_US_CUP / 48 },
  tbsp: { unit: "tbsp", kind: "volume", factor: ML_PER_US_CUP / 16 },
  fl_oz: { unit: "fl_oz", kind: "volume", factor: ML_PER_US_CUP / 8 },
  cup: { unit: "cup", kind: "volume", factor: ML_PER_US_CUP },
  pint: { unit: "pint", kind: "volume", factor: ML_PER_US_CUP * 2 },
  quart: { unit: "quart", kind: "volume", factor: ML_PER_US_CUP * 4 },
  cubic_inch: { unit: "cubic_inch", kind: "volume", factor: 16.387064 },

  piece: { unit: "piece", kind: "count" },
  clove: { unit: "clove", kind: "count" },
  slice: { unit: "slice", kind: "count" },
  stalk: { unit: "stalk", kind: "count" },
  sprig: { unit: "sprig", kind: "count" },
  leaf: { unit: "leaf", kind: "count" },
  head: { unit: "head", kind: "count" },
  stick: { unit: "stick", kind: "count" },
  ear: { unit: "ear", kind: "count" },
  bunch: { unit: "bunch", kind: "count" },
  can: { unit: "can", kind: "count" },

  // No standard weight or volume. pinch/dash get a flagged estimate in to-grams.ts;
  // handful has none and is reported as unknown.
  pinch: { unit: "pinch", kind: "vague" },
  dash: { unit: "dash", kind: "vague" },
  handful: { unit: "handful", kind: "vague" },
};

/** Words people write, mapped to a unit key above. Lower-case, no trailing dot. */
const ALIASES: Record<string, string> = {
  g: "g", gm: "g", gms: "g", gr: "g", gram: "g", grams: "g", gramme: "g", grammes: "g",
  kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", kilograms: "kg",
  mg: "mg", milligram: "mg", milligrams: "mg",
  oz: "oz", ozs: "oz", ounce: "oz", ounces: "oz",
  lb: "lb", lbs: "lb", pound: "lb", pounds: "lb",
  ml: "ml", mls: "ml", millilitre: "ml", millilitres: "ml", milliliter: "ml", milliliters: "ml", cc: "ml",
  l: "l", ltr: "l", litre: "l", litres: "l", liter: "l", liters: "l",
  tsp: "tsp", tsps: "tsp", teaspoon: "tsp", teaspoons: "tsp", t: "tsp",
  tbsp: "tbsp", tbsps: "tbsp", tbs: "tbsp", tbl: "tbsp", tablespoon: "tbsp", tablespoons: "tbsp", T: "tbsp",
  "fl oz": "fl_oz", "fl. oz": "fl_oz", "fluid ounce": "fl_oz", "fluid ounces": "fl_oz",
  cup: "cup", cups: "cup", c: "cup",
  pint: "pint", pints: "pint", pt: "pint",
  quart: "quart", quarts: "quart", qt: "quart",
  piece: "piece", pieces: "piece", pc: "piece", pcs: "piece", whole: "piece", nos: "piece",
  clove: "clove", cloves: "clove",
  slice: "slice", slices: "slice",
  stalk: "stalk", stalks: "stalk", rib: "stalk", ribs: "stalk",
  sprig: "sprig", sprigs: "sprig",
  leaf: "leaf", leaves: "leaf",
  head: "head", heads: "head",
  stick: "stick", sticks: "stick",
  ear: "ear", ears: "ear",
  bunch: "bunch", bunches: "bunch",
  can: "can", cans: "can", tin: "can", tins: "can",
  pinch: "pinch", pinches: "pinch",
  dash: "dash", dashes: "dash",
  handful: "handful", handfuls: "handful",
};

/** Longest aliases first, so "fl oz" wins over "fl" and "tablespoons" over "t". */
const ALIAS_KEYS = Object.keys(ALIASES).sort((a, b) => b.length - a.length);

export interface UnitMatch {
  unit: string;
  /** How many characters of the input the unit used (including a trailing dot). */
  length: number;
}

/**
 * Read a unit at the start of `text` ("cups flour" → cup). Case-insensitive, except the
 * single letters "T" (tablespoon) and "t" (teaspoon), the old recipe-card convention.
 */
export function matchUnit(text: string): UnitMatch | null {
  for (const alias of ALIAS_KEYS) {
    const candidate = text.slice(0, alias.length);
    const sameCase = alias.length === 1 && /[tT]/.test(alias);
    const equal = sameCase ? candidate === alias : candidate.toLowerCase() === alias.toLowerCase();
    if (!equal) continue;
    let length = alias.length;
    if (text[length] === ".") length += 1; // "tbsp." / "oz."
    const next = text[length];
    // A unit must end at a word boundary: "c" must not eat the "c" of "cream".
    if (next !== undefined && /[a-z]/i.test(next)) continue;
    return { unit: ALIASES[alias], length };
  }
  return null;
}

/** Normalise a free-text unit (e.g. from the LLM parser) to a unit key, or null. */
export function normalizeUnit(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = matchUnit(trimmed);
  return match && match.length >= trimmed.replace(/\.$/, "").length ? match.unit : null;
}

export function unitInfo(unit: string): UnitInfo | undefined {
  return UNITS[unit];
}
