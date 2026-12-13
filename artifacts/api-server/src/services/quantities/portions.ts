/**
 * USDA household measures (src/data/usda-portions.json, built by
 * scripts/importers/usda-portions.ts) and the two choices made from them:
 *   1. which USDA food in the ingredient's group the recipe line means, and
 *   2. which of that food's measures matches the line's unit, size and preparation.
 * Both choices are deterministic and explained back to the caller as notes.
 */
import portionsFile from "../../data/usda-portions.json";

export interface UsdaPortion {
  unit: string;
  size?: string;
  qualifier?: string;
  grams: number;
  seq: number;
}

export interface UsdaFood {
  fdcId: number;
  description: string;
  portions: UsdaPortion[];
}

export type PortionIndex = Record<string, UsdaFood[]>;

export const USDA_PORTIONS: PortionIndex = (portionsFile as { groups: PortionIndex }).groups;

/**
 * Words that describe the default form of a food. "Egg, whole, raw, fresh" is just
 * "egg", while "egg, yolk, raw" is something more specific.
 */
const NEUTRAL = new Set([
  "raw", "fresh", "whole", "regular", "plain", "enriched", "unenriched", "granulated", "fluid",
  "commercial", "with", "without", "added", "vitamin", "a", "d", "and", "or", "of", "in", "includes",
  "the", "usda", "usda's", "nfs", "type", "types", "all", "for", "food", "distribution", "program", "foods",
  // USDA's wording for the everyday version: "Milk, whole, 3.25% milkfat", "Oil, olive, salad or cooking".
  "milkfat", "salad", "cooking", "ripe", "year", "round", "average", "beverage", "beverages", "carbonated",
]);

/**
 * Words for a processed or stand-in form of a food. "Tomatoes, sun-dried" is not what "1 cup
 * tomatoes" means, so these count 3x as much as other extra words, unless the line
 * itself says them ("1 cup sun-dried tomatoes").
 */
const PROCESSED = new Set([
  "dried", "sun-dried", "dehydrated", "dry", "canned", "frozen", "cooked", "boiled", "baked", "fried",
  "roasted", "toasted", "powder", "mix", "juice", "sauce", "paste", "flake", "concentrate", "prepared",
  "instant", "pickled", "smoked", "cured", "condensed", "evaporated",
  // Not the food itself at all.
  "substitute", "imitation",
]);
const PROCESSED_WEIGHT = 3;

function stripPlural(word: string): string {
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

function isNeutral(token: string): boolean {
  return NEUTRAL.has(token) || /^[\d.%-]+$/.test(token);
}

export interface FoodMatch {
  /** Best match first. Only foods that match as many name words as the best one. */
  foods: UsdaFood[];
  /** True when the foods came from the ingredient's own group (same as its nutrition). */
  inGroup: boolean;
  /**
   * Set when the database group looks wrong for this name, e.g. "cola" resolved to
   * "baking chocolate" or "honey" to "honey roll sausage". The optimizer should not
   * trust such a line until the ingredient match is fixed.
   */
  groupWarning?: string;
}

interface Ranked {
  foods: UsdaFood[];
  matched: number;
  extra: number;
}

/** How much a USDA description says beyond the line's name (lower is closer). */
function extraScore(desc: string[], wanted: Set<string>): number {
  let score = 0;
  for (const t of desc) {
    if (wanted.has(t) || isNeutral(t)) continue;
    score += PROCESSED.has(t) ? PROCESSED_WEIGHT : 1;
  }
  return score;
}

const descTokenCache = new WeakMap<UsdaFood, string[]>();
function descTokens(food: UsdaFood): string[] {
  let t = descTokenCache.get(food);
  if (!t) descTokenCache.set(food, (t = tokens(food.description)));
  return t;
}

function rank(pool: UsdaFood[], nameTokens: string[]): Ranked | null {
  if (pool.length === 0) return null;
  const wanted = new Set(nameTokens);
  const scored = pool
    .map((food) => {
      const desc = descTokens(food);
      const matched = new Set(desc.filter((t) => wanted.has(t))).size;
      const extra = extraScore(desc, wanted);
      return { food, matched, extra };
    })
    // Ties: the food USDA weighs in more ways (common foods get more household
    // measures: "tomatoes, red, ripe, raw" over "tomatoes, yellow, raw"), then fdcId.
    .sort(
      (a, b) =>
        b.matched - a.matched || a.extra - b.extra || b.food.portions.length - a.food.portions.length || a.food.fdcId - b.food.fdcId,
    );
  const best = scored[0];
  return { foods: scored.filter((r) => r.matched === best.matched).map((r) => r.food), matched: best.matched, extra: best.extra };
}

/** Foods anywhere in USDA whose description contains every non-neutral word of the name. */
function rankByName(nameTokens: string[], required: string[], index: PortionIndex): Ranked | null {
  if (required.length === 0) return null;
  const pool: UsdaFood[] = [];
  for (const foods of Object.values(index)) {
    for (const f of foods) {
      const desc = new Set(descTokens(f));
      if (required.every((t) => desc.has(t))) pool.push(f);
    }
  }
  return rank(pool, nameTokens);
}

/**
 * Rank the USDA foods the recipe line may mean. Rank by (1) most words of the line's
 * name found in the USDA description, then (2) fewest extra words in the description
 * (processed-form words count 3x), then (3) most USDA household measures, then (4)
 * lowest fdcId, so ties always break the same way.
 *
 * Foods come from the ingredient's database group, so grams and nutrition describe the
 * same food. Only when the group's own name has words the line doesn't ("honey" →
 * "honey roll sausage") is the group checked against a by-name match (groupWarning).
 */
export function rankFoods(name: string, group: string | null, index: PortionIndex = USDA_PORTIONS): FoodMatch | null {
  // Every word the user wrote counts toward a match ("whole milk" wants "whole"); neutral
  // words only stop counting as unwanted extras in a USDA description.
  const nameTokens = tokens(name);
  const required = nameTokens.filter((t) => !isNeutral(t));
  const inGroup = rank(group ? (index[group] ?? []) : [], nameTokens);
  const byName = rankByName(nameTokens, required, index);
  if (!inGroup) return byName ? { foods: byName.foods, inGroup: false } : null;

  // "rice" → "rice" or "brown sugar" → "sugar": the group only uses the line's own
  // words, so it is the ingredient the line means. Trust it.
  const nameSet = new Set(nameTokens);
  const groupOnlyWords = tokens(group!).filter((t) => !nameSet.has(t) && !isNeutral(t));
  if (groupOnlyWords.length === 0) return { foods: inGroup.foods, inGroup: true };

  // A food named exactly like the line, with fewer extra words than anything in the
  // group, means the group is probably the wrong ingredient: weigh by name and say so.
  if (byName && byName.extra < inGroup.extra && !index[group!]?.includes(byName.foods[0])) {
    // Keep only the foods that are exactly as good as the top one (not, say, the sausage
    // that also has "honey" in its name).
    const wanted = new Set(nameTokens);
    const top = byName.foods.filter((f) => extraScore(descTokens(f), wanted) === byName.extra);
    return {
      foods: top,
      inGroup: false,
      groupWarning: `'${name}' resolved to '${group}', but USDA '${byName.foods[0].description}' matches the name better; weighed that. Check the ingredient match.`,
    };
  }
  if (inGroup.matched === 0) {
    return {
      foods: inGroup.foods,
      inGroup: true,
      groupWarning: `'${name}' resolved to '${group}', and no USDA food in that group is named like it. Check the ingredient match.`,
    };
  }
  return { foods: inGroup.foods, inGroup: true };
}

/** Recipe words for the same cut as USDA's wording. */
const PREP_SYNONYMS: Record<string, string> = { diced: "chopped", cubed: "chopped", minced: "chopped" };

export interface PortionChoice {
  portion: UsdaPortion;
  /** Set when the choice was not obvious from the line (e.g. "cup packed" assumed). */
  assumption?: string;
}

/**
 * Pick the food's measure for `unit` (and `size`, if the line gave one). Prefer the
 * measure whose USDA wording matches the line's preparation ("cup, chopped" for
 * "chopped onion"), then one with no extra wording, then USDA's first listed one.
 */
export function selectPortion(
  food: UsdaFood,
  unit: string,
  opts: { size?: string; preparation?: string | null } = {},
): PortionChoice | null {
  const candidates = food.portions.filter((p) => p.unit === unit && (opts.size ? p.size === opts.size : !p.size));
  if (candidates.length === 0) return null;

  const prepTokens = new Set(tokens(opts.preparation ?? "").map((t) => PREP_SYNONYMS[t] ?? t));
  if (prepTokens.size > 0) {
    const scored = candidates
      .map((p) => ({ p, overlap: tokens(p.qualifier ?? "").filter((t) => prepTokens.has(t)).length }))
      .filter((x) => x.overlap > 0)
      .sort((a, b) => b.overlap - a.overlap || a.p.seq - b.p.seq);
    if (scored.length) return { portion: scored[0].p };
  }
  const plain = candidates.find((p) => isPlainQualifier(p.qualifier));
  if (plain) return { portion: plain };

  const first = [...candidates].sort((a, b) => a.seq - b.seq)[0];
  const others = candidates.filter((p) => p !== first).map((p) => `"${p.qualifier}" ${p.grams} g`);
  return {
    portion: first,
    assumption: `USDA weighs ${unit} as "${first.qualifier}" (${first.grams} g)${others.length ? ` or ${others.join(", ")}` : ""}; used the first`,
  };
}

/**
 * A measure counts as the plain one when its USDA wording, ignoring brackets, only uses
 * default-form words: "", "(8 fl oz)", "fluid (yields 2 cups whipped)", "whole".
 */
function isPlainQualifier(qualifier: string | undefined): boolean {
  if (!qualifier) return true;
  return tokens(qualifier.replace(/\([^)]*\)/g, " ")).every(isNeutral);
}

/** The food's size-specific measures for a count unit, e.g. small/medium/large onion. */
export function sizedPortions(food: UsdaFood, unit: string): UsdaPortion[] {
  return food.portions.filter((p) => p.unit === unit && p.size);
}
