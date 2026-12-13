/**
 * Word rules for comparing an ingredient name with a USDA food description.
 * Shared by ingredient matching (match.ts) and the gram converter (quantities/portions.ts),
 * so both read "Milk, whole, 3.25% milkfat" the same way.
 */

/**
 * Words that describe the default form of a food. "Egg, whole, raw, fresh" is just
 * "egg", while "egg, yolk, raw" is something more specific.
 */
export const NEUTRAL = new Set([
  "raw", "fresh", "whole", "regular", "plain", "enriched", "unenriched", "granulated", "fluid",
  "commercial", "with", "without", "added", "vitamin", "a", "d", "and", "or", "of", "in", "includes",
  "the", "usda", "usda's", "nfs", "type", "types", "all", "for", "food", "distribution", "program", "foods",
  // USDA's wording for the everyday version: "Milk, whole, 3.25% milkfat", "Oil, olive, salad or cooking".
  "milkfat", "salad", "cooking", "ripe", "year", "round", "average", "beverage", "beverages", "carbonated",
]);

/**
 * Words for a processed or stand-in form of a food. "Tomatoes, sun-dried" is not what
 * "tomatoes" means, so these count 3x as much as other extra words, unless the
 * ingredient itself says them ("sun-dried tomatoes").
 */
export const PROCESSED = new Set([
  "dried", "sun-dried", "dehydrated", "dry", "canned", "frozen", "cooked", "boiled", "baked", "fried",
  "roasted", "toasted", "powder", "mix", "juice", "sauce", "paste", "flake", "concentrate", "prepared",
  "instant", "pickled", "smoked", "cured", "condensed", "evaporated",
  // Not the food itself at all.
  "substitute", "imitation",
]);
export const PROCESSED_WEIGHT = 3;

/**
 * Words for a diet or flavour variant. "Cheese, mozzarella, nonfat" and "Snacks, potato
 * chips, barbecue-flavor" are real foods, but not what a recipe means by "mozzarella"
 * or "potato chips", so they count 2x, again unless the ingredient says them.
 */
export const VARIANT = new Set([
  "nonfat", "lowfat", "low-fat", "fat-free", "reduced", "light", "lite", "low", "free", "skim",
  "sugar-free", "diet", "low-calorie", "low-sodium", "flavor", "flavored", "meatless",
]);
export const VARIANT_WEIGHT = 2;

export function stripPlural(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.endsWith("oes")) return word.slice(0, -2); // tomatoes → tomato
  if (word.endsWith("ves")) return `${word.slice(0, -3)}f`;
  if (word.endsWith("s") && !word.endsWith("ss") && !word.endsWith("us")) return word.slice(0, -1);
  return word;
}

/** Lower-case singular words. Bracketed words count: USDA puts "(fat free or skim)" there. */
export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9%'-]+/)
    .filter(Boolean)
    .map(stripPlural);
}

export function isNeutral(token: string): boolean {
  return NEUTRAL.has(token) || /^[\d.%-]+$/.test(token);
}

/** "dried-frozen" is as processed as "dried"; "barbecue-flavor" is a flavour variant. */
function wordWeight(t: string): number {
  const parts = [t, ...t.split("-")];
  if (parts.some((w) => PROCESSED.has(w))) return PROCESSED_WEIGHT;
  if (parts.some((w) => VARIANT.has(w))) return VARIANT_WEIGHT;
  return 1;
}

/** How much a USDA description says beyond the ingredient's words (lower is closer). */
export function extraScore(desc: string[], wanted: Set<string>): number {
  let score = 0;
  for (const t of desc) {
    if (wanted.has(t) || isNeutral(t)) continue;
    score += wordWeight(t);
  }
  return score;
}
