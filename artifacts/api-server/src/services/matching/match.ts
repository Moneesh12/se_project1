/**
 * Ingredient matching: which ONE USDA food does "honey" or "skim milk" mean?
 *
 * Order (see docs/decisions/0003-ingredient-matching.md):
 *   1. reviewed  — a hand-checked table of common ingredients (src/data/reviewed-matches.json)
 *   2. lexical   — generic USDA foods (no brands, restaurant dishes, ready meals or baby
 *                  food) that contain every word of the name, plainest form first
 *   3. none      — say so; never fall back to "any food whose name contains the word"
 *
 * Pure functions over an in-memory index, so they are fast and easy to test.
 */
import { extraScore, isNeutral, PROCESSED, tokens } from "./food-text";

export interface FoodRecord {
  fdcId: number;
  dataType: string;
  description: string;
  category: string;
  /** USDA's food category ("Dairy and Egg Products"); drives substitute families. */
  foodCategory?: string | null;
  groupName: string;
  generic: boolean;
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  sugar: number | null;
  sodium: number | null;
  /** Optional so older rows and test fixtures without them still type-check. */
  fiber?: number | null;
  saturatedFat?: number | null;
}

export interface FoodIndex {
  byId: Map<number, FoodRecord>;
  /** Generic foods only, per word of their description. */
  byToken: Map<string, FoodRecord[]>;
  /** Generic foods only, per ingredient group name. */
  byGroup: Map<string, FoodRecord[]>;
  descTokens: Map<number, string[]>;
  /** Words of the part of the description that names the food (see nameWords). */
  nameTokens: Map<number, string[]>;
  /** Words of the first part of the description: "Tofu yogurt" in "Tofu yogurt". */
  headTokens: Map<number, string[]>;
  /** Foods whose first part is a category ("Cheese", "Oil"), not a food. */
  categoryHead: Set<number>;
  /** Words in brackets, where USDA puts synonyms: "Butter, clarified butter (ghee)". */
  bracketTokens: Map<number, string[]>;
}

/** A first part USDA uses for this many different kinds of food is a category. */
export const CATEGORY_HEAD_MIN_KINDS = 5;

function parts(description: string): string[][] {
  return description.replace(/\([^)]*\)/g, " ").split(",").map((p) => tokens(p));
}

/**
 * First parts that name a category, not a food: "Cheese" (cheddar, mozzarella, …),
 * "Oil" (olive, canola, …). Found from the data: a first part used with at least
 * CATEGORY_HEAD_MIN_KINDS different second parts. "Pickle relish" (sweet, hamburger,
 * hot dog) is a food, so "Pickle relish, hot dog" is relish, not a hot dog.
 */
export function findCategoryHeads(foods: FoodRecord[]): Set<string> {
  const kinds = new Map<string, Set<string>>();
  for (const f of foods) {
    if (!f.generic) continue;
    const [head, second] = parts(f.description);
    const key = (head ?? []).join(" ");
    if (!kinds.has(key)) kinds.set(key, new Set());
    if (second?.length) kinds.get(key)!.add(second.join(" "));
  }
  const heads = new Set(CLASS_HEADS);
  for (const [head, set] of kinds) if (set.size >= CATEGORY_HEAD_MIN_KINDS) heads.add(head);
  return heads;
}

export function buildFoodIndex(foods: FoodRecord[]): FoodIndex {
  const index: FoodIndex = { byId: new Map(), byToken: new Map(), byGroup: new Map(), descTokens: new Map(), nameTokens: new Map(), headTokens: new Map(), categoryHead: new Set(), bracketTokens: new Map() };
  const categoryHeads = findCategoryHeads(foods);
  for (const f of foods) {
    index.byId.set(f.fdcId, f);
    if (!f.generic) continue;
    const desc = tokens(f.description);
    index.descTokens.set(f.fdcId, desc);
    index.nameTokens.set(f.fdcId, nameWords(f.description));
    const head = parts(f.description)[0] ?? [];
    index.headTokens.set(f.fdcId, head);
    if (categoryHeads.has(head.join(" ")) || head.every((t) => CLASS_HEADS.has(t) || isNeutral(t))) index.categoryHead.add(f.fdcId);
    index.bracketTokens.set(f.fdcId, tokens((f.description.match(/\(([^)]*)\)/g) ?? []).join(" ")));
    for (const t of new Set(desc)) {
      const list = index.byToken.get(t);
      if (list) list.push(f);
      else index.byToken.set(t, [f]);
    }
    const group = index.byGroup.get(f.groupName);
    if (group) group.push(f);
    else index.byGroup.set(f.groupName, [f]);
  }
  return index;
}

/**
 * Words that describe how an ingredient is cut or sold, never which food it is.
 * "chopped onion" is still "Onions, raw".
 */
const IGNORABLE = new Set([
  "organic", "chopped", "minced", "diced", "sliced", "grated", "shredded", "cubed", "crushed", "peeled",
  "finely", "freshly", "large", "small", "medium", "softened", "melted", "packed", "store-bought", "homemade",
]);

/**
 * First words of USDA descriptions that name a class, not the food:
 * "Beverages, carbonated, cola", "Spices, cumin seed", "Candies, milk chocolate".
 */
const CLASS_HEADS = new Set(["beverage", "spice", "candy", "snack", "nut", "seed", "cereal", "alcoholic", "sweetener"]);

/**
 * The words that NAME a USDA food: USDA writes "Food, kind, details" ("Cheese,
 * mozzarella, whole milk", "Oil, olive, salad or cooking"), and only the first two
 * parts name it. Details never do: "Candies, milk chocolate, with almonds" is
 * chocolate, not almond milk.
 */
export function nameWords(description: string): string[] {
  const p = parts(description);
  // "Beverages, carbonated, cola": the second part says nothing, so the name runs on.
  const plainSecond = (p[1] ?? []).every(isNeutral);
  return p.slice(0, plainSecond ? 3 : 2).flat();
}

/** The words of an ingredient name that a matching USDA food must contain. */
export function matchKey(text: string): string {
  return tokens(text).filter((t) => !IGNORABLE.has(t)).join(" ");
}

export type MatchMethod = "reviewed" | "lexical" | "none";

export interface FoodMatch {
  food: FoodRecord | null;
  method: MatchMethod;
  /** One line a reviewer can read: why this food. */
  reason: string;
}

interface Scored {
  food: FoodRecord;
  headOk: boolean;
  matched: number;
  headExtra: number;
  extra: number;
  complete: boolean;
}

const NUTRIENTS = ["calories", "protein", "carbs", "fat", "sugar", "sodium"] as const;

function score(food: FoodRecord, wanted: Set<string>, index: FoodIndex): Scored {
  const desc = index.descTokens.get(food.fdcId)!;
  const named = new Set([...index.nameTokens.get(food.fdcId)!, ...index.bracketTokens.get(food.fdcId)!]);
  return {
    food,
    // The food must be NAMED after the ingredient, not just mention it in its details
    // ("Crackers, cheese" is a cracker, not cheese), and its first part must be the
    // ingredient or a category: "Pickle relish, hot dog" is relish, "Cheese, mozzarella"
    // is mozzarella. A bracketed synonym also names it: "Butter, clarified butter (ghee)".
    headOk:
      ([...wanted].every((t) => isNeutral(t) || named.has(t)) &&
        (index.headTokens.get(food.fdcId)!.some((t) => wanted.has(t)) || index.categoryHead.has(food.fdcId))) ||
      index.bracketTokens.get(food.fdcId)!.some((t) => wanted.has(t) && !isNeutral(t)),
    matched: new Set(desc.filter((t) => wanted.has(t))).size,
    // Words the first part adds: "Tofu yogurt" adds "tofu" to "yogurt", "Yogurt" adds none.
    headExtra: index.headTokens.get(food.fdcId)!.filter((t) => !wanted.has(t) && !isNeutral(t) && !CLASS_HEADS.has(t)).length,
    extra: extraScore(desc, wanted),
    complete: NUTRIENTS.every((k) => food[k] !== null),
  };
}

/**
 * Plainest form first: (1) named after the ingredient, (2) most of its words,
 * (3) fewest words added to the food's first part, (4) fewest extra words overall
 * (processed forms count 3x, diet/flavour variants 2x), (5) complete USDA nutrition,
 * (6) lowest fdcId, so the same name always gives the same food.
 */
function compare(a: Scored, b: Scored): number {
  return (
    Number(b.headOk) - Number(a.headOk) ||
    b.matched - a.matched ||
    a.headExtra - b.headExtra ||
    a.extra - b.extra ||
    Number(b.complete) - Number(a.complete) ||
    a.food.fdcId - b.food.fdcId
  );
}

/** Generic foods containing every identifying word of the name, best first. */
export function rankLexical(text: string, index: FoodIndex, pool?: FoodRecord[]): Scored[] {
  const key = tokens(text).filter((t) => !IGNORABLE.has(t));
  const required = key.filter((t) => !isNeutral(t));
  if (required.length === 0) return [];
  // A processed word the user didn't write ("dried") must not be required, but one
  // they did write ("dried apricots") must be.
  const wanted = new Set(key);
  let candidates: FoodRecord[];
  if (pool) {
    candidates = pool.filter((f) => {
      const d = new Set(index.descTokens.get(f.fdcId) ?? []);
      return required.every((t) => d.has(t));
    });
  } else {
    const lists = required.map((t) => index.byToken.get(t) ?? []);
    lists.sort((x, y) => x.length - y.length);
    candidates = lists[0].filter((f) => {
      const d = new Set(index.descTokens.get(f.fdcId)!);
      return required.every((t) => d.has(t));
    });
  }
  return candidates.map((f) => score(f, wanted, index)).sort(compare);
}

export function matchFood(text: string, index: FoodIndex, reviewed: Map<string, number>): FoodMatch {
  const key = matchKey(text);
  if (!key) return { food: null, method: "none", reason: "empty name" };

  const reviewedId = reviewed.get(key);
  if (reviewedId !== undefined) {
    const food = index.byId.get(reviewedId);
    if (food) return { food, method: "reviewed", reason: `reviewed table: '${key}' → fdc ${food.fdcId}` };
  }

  const ranked = rankLexical(text, index).filter((s) => s.headOk);
  if (ranked.length === 0) {
    return { food: null, method: "none", reason: `no generic USDA food is named '${key}'` };
  }
  const best = ranked[0];
  const processed = (index.descTokens.get(best.food.fdcId) ?? []).filter((t) => PROCESSED.has(t) && !key.split(" ").includes(t));
  return {
    food: best.food,
    method: "lexical",
    reason:
      `plainest generic USDA food named '${key}' (${ranked.length} candidates)` +
      (processed.length ? `; note: it is ${processed.join(", ")}` : ""),
  };
}

/**
 * The food that stands for a whole ingredient group in candidate lists: the plainest
 * generic food in the group. Null when the group has only brands, restaurant dishes
 * or ready meals ("subway", "kfc"), so the group is not offered as a substitute.
 */
export function representativeFood(groupName: string, index: FoodIndex): FoodRecord | null {
  const pool = index.byGroup.get(groupName);
  if (!pool?.length) return null;
  const ranked = rankLexical(groupName, index, pool);
  if (ranked.length) return ranked[0].food;
  // Group names like "tomato and vegetable juice" may not appear word for word.
  return [...pool].sort((a, b) => a.fdcId - b.fdcId)[0];
}
