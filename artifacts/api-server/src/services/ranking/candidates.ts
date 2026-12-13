/**
 * Candidate generation: which USDA foods could replace this one?
 *
 * Three sources, all real generic USDA foods:
 *   1. "variant"  — healthier versions of the same food: the same USDA group (first part
 *                   of the name) or named with the words the user typed:
 *                   whole milk → nonfat milk, ground beef → 95% lean, bacon → turkey bacon
 *   2. "neighbor" — the plainest food of each other ingredient group in a compatible
 *                   family (families.ts) with a similar nutrient shape: sour cream → yogurt
 *   3. "direct"   — swaps from the curated substitution dataset, matched to USDA foods:
 *                   butter → applesauce
 *
 * Then hard filters, before any scoring:
 *   - never a waterier form: dry pasta is never "replaced" by cooked pasta, nor sugar by a
 *     syrup, which only look lighter per 100 g because they hold water
 *   - complete nutrition (calories, protein, carbs, fat, sodium), no rare foods
 *   - healthier by the FDA 25% rule (healthier.ts)
 */
import { isNeutral, tokens } from "../matching/food-text";
import { nameWords, type FoodIndex, type FoodRecord } from "../matching/match";
import { displayName } from "./display-name";
import { familiesCompatible, familyOf, headOf, NOT_A_SUBSTITUTE, UNUSUAL_HEADS, type Family } from "./families";
import { healthierVerdict, type HealthierVerdict } from "./healthier";

export type CandidateSource = "variant" | "neighbor" | "direct";

export interface Candidate {
  food: FoodRecord;
  name: string;
  source: CandidateSource;
  family: Family | null;
  shapeSimilarity: number;
  verdict: HealthierVerdict;
  directConfidence?: number;
}

/** Words that change how much water a food holds, so per-100 g numbers aren't comparable. */
const STATE_WORDS = new Set([
  "cooked", "boiled", "baked", "broiled", "roasted", "fried", "grilled", "braised", "stewed", "steamed",
  "microwaved", "heated", "prepared", "reconstituted", "dry", "dried", "dehydrated", "drained", "toasted",
  "pan-broiled", "pan-fried", "simmered", "powder", "concentrate", "condensed", "evaporated", "frozen",
]);
/**
 * Words for a WATERIER form: cooked in water, or a syrup or liquid. Per 100 g such a food
 * always looks lighter than the dry original (cooked pasta vs dry pasta, syrup vs sugar)
 * without being a healthier choice, so a candidate may not have one the original lacks.
 */
const WATERY = new Set([
  "cooked", "boiled", "braised", "stewed", "steamed", "simmered", "reconstituted", "prepared", "heated", "microwaved",
  "drained", "syrup", "liquid",
]);

/** True when the candidate is a waterier form than the original (see WATERY). */
export function waterier(candidate: string, original: string): boolean {
  const have = new Set(stateOf(original, WATERY).split(" ").filter(Boolean));
  return stateOf(candidate, WATERY).split(" ").filter(Boolean).some((w) => !have.has(w));
}

/** Neighbors with a nutrient shape at least this close (cosine of energy shares). */
export const MIN_SHAPE_SIMILARITY = 0.85;
/** Below this many kcal per 100 g, shape is noise (salt, cola, lettuce): not checked. */
export const SHAPE_MIN_KCAL = 50;
export const MAX_NEIGHBORS = 150;

export function stateOf(description: string, words: Set<string> = STATE_WORDS): string {
  return [...new Set(tokens(description).flatMap((t) => [t, ...t.split("-")]).filter((t) => words.has(t)))].sort().join(" ");
}

/**
 * The swap must cut what the food is mostly made of, when that is fat or sugar: butter
 * must get less fatty, sugar less sugary. For a fat, cutting SATURATED fat counts:
 * olive oil for lard is still all fat, but a much better fat.
 */
export function dominantKeyNutrient(f: Pick<FoodRecord, "protein" | "carbs" | "fat" | "sugar" | "calories">): "fat" | "sugar" | null {
  const kcal = f.calories ?? 0;
  if (kcal <= 0) return null;
  if (9 * (f.fat ?? 0) > 0.5 * kcal) return "fat";
  if (4 * (f.sugar ?? 0) > 0.5 * kcal) return "sugar";
  return null;
}

/**
 * Where a food's energy comes from: protein, starch, sugar, fat. Butter and olive oil
 * are close (almost all fat); milk and oil are not. Independent of water content.
 */
export function energyShape(f: Pick<FoodRecord, "protein" | "carbs" | "fat" | "sugar">): number[] {
  const sugar = Math.max(0, f.sugar ?? 0);
  const carbs = Math.max(0, f.carbs ?? 0);
  return [4 * Math.max(0, f.protein ?? 0), 4 * Math.max(0, carbs - sugar), 4 * Math.min(sugar, carbs || sugar), 9 * Math.max(0, f.fat ?? 0)];
}

export function shapeSimilarity(a: FoodRecord, b: FoodRecord): number {
  const x = energyShape(a);
  const y = energyShape(b);
  const dot = x.reduce((s, v, i) => s + v * y[i], 0);
  const nx = Math.hypot(...x);
  const ny = Math.hypot(...y);
  return nx && ny ? dot / (nx * ny) : 0;
}

/**
 * The plainest food of every KIND, computed once per index: one cheddar, one swiss,
 * one stevia, one sucralose, instead of 400 near-identical rows. A kind is the part of
 * the description that names the food ("Cheese, cheddar"); the plainest is the one with
 * the shortest description, then complete nutrition, then the lowest fdcId.
 */
const representativeCache = new WeakMap<FoodIndex, FoodRecord[]>();
export function representatives(index: FoodIndex): FoodRecord[] {
  let reps = representativeCache.get(index);
  if (!reps) {
    const byKind = new Map<string, FoodRecord>();
    for (const pool of index.byGroup.values()) {
      for (const food of pool) {
        const kind = nameWords(food.description).join(" ");
        const prev = byKind.get(kind);
        if (!prev || plainer(food, prev)) byKind.set(kind, food);
      }
    }
    reps = [...byKind.values()];
    representativeCache.set(index, reps);
  }
  return reps;
}

function plainer(a: FoodRecord, b: FoodRecord): boolean {
  const la = descLength(a);
  const lb = descLength(b);
  if (la !== lb) return la < lb;
  const ca = hasCoreNutrition(a);
  const cb = hasCoreNutrition(b);
  if (ca !== cb) return ca;
  return a.fdcId < b.fdcId;
}
const descLength = (f: FoodRecord) => tokens(f.description).length;

const hasCoreNutrition = (f: FoodRecord) =>
  [f.calories, f.protein, f.carbs, f.fat, f.sodium].every((v) => typeof v === "number");

export interface CandidateInput {
  original: FoodRecord;
  /** What the user typed: its words also find variants ("bacon" → "Bacon, turkey"). */
  queryText?: string;
  index: FoodIndex;
  /** Foods from the curated substitution dataset, already matched, with confidence. */
  direct?: { food: FoodRecord; confidence: number }[];
}

export function generateCandidates({ original, queryText, index, direct = [] }: CandidateInput): Candidate[] {
  const origFamily = familyOf(original);
  const origState = stateOf(original.description);
  const mustCut = dominantKeyNutrient(original);
  const compatible = (food: FoodRecord) => {
    const fam = familyOf(food);
    return origFamily !== null && fam !== null && familiesCompatible(origFamily, fam);
  };
  const origName = displayName(original.description);
  const found = new Map<number, { food: FoodRecord; source: CandidateSource; confidence?: number }>();
  const add = (food: FoodRecord, source: CandidateSource, confidence?: number) => {
    if (!found.has(food.fdcId)) found.set(food.fdcId, { food, source, confidence });
  };

  // 1. Variants: foods NAMED like the original ("Milk, nonfat" for "Milk, whole") or with
  //    every word the user typed ("Bacon, turkey" for "bacon"). Same family only.
  const keys = [nameWords(original.description), tokens(queryText ?? "")]
    .map((ws) => ws.filter((t) => !isNeutral(t)))
    .filter((ws) => ws.length > 0);
  for (const key of keys) {
    for (const food of index.byToken.get(key[0]) ?? []) {
      const named = new Set([...(index.nameTokens.get(food.fdcId) ?? []), ...(index.bracketTokens.get(food.fdcId) ?? [])]);
      if (key.every((t) => named.has(t)) && compatible(food) && stateOf(food.description) === origState) add(food, "variant");
    }
  }
  // Same group but named differently (beef brisket for ground beef): just a neighbor.
  for (const food of index.byGroup.get(original.groupName) ?? []) if (compatible(food)) add(food, "neighbor");

  // 2. Neighbors: the plainest food of every group, in a compatible family, similar shape.
  if (origFamily) {
    const neighbors: { food: FoodRecord; sim: number }[] = [];
    for (const food of representatives(index)) {
      if (!food || food.fdcId === original.fdcId) continue;
      if (!compatible(food)) continue;
      // Shape needs energy to compare: skip it for near-zero originals (salt, cola) and for
      // sweeteners, whose sugar-free versions are bulked with starch.
      const lowCal = origFamily === "sweetener" || (original.calories ?? 0) < SHAPE_MIN_KCAL;
      const sim = shapeSimilarity(original, food);
      if (!lowCal && sim < MIN_SHAPE_SIMILARITY) continue;
      neighbors.push({ food, sim: lowCal ? 0.5 : sim });
    }
    neighbors.sort((a, b) => b.sim - a.sim || a.food.fdcId - b.food.fdcId);
    for (const n of neighbors.slice(0, MAX_NEIGHBORS)) add(n.food, "neighbor");
  }

  // 3. Curated dataset swaps, if they stay in a compatible family (the dataset also
  //    pairs olive oil with pork).
  for (const d of direct) if (compatible(d.food)) add(d.food, "direct", d.confidence);

  const out = new Map<string, Candidate>();
  for (const { food, source, confidence } of found.values()) {
    if (food.fdcId === original.fdcId || !food.generic || !hasCoreNutrition(food)) continue;
    if (UNUSUAL_HEADS.has(headOf(food.description)) || NOT_A_SUBSTITUTE.test(food.description)) continue;
    if (waterier(food.description, original.description)) continue;
    const name = displayName(food.description);
    if (name === origName) continue;
    const verdict = healthierVerdict(original, food);
    if (!verdict.healthier) continue;
    if (mustCut === "sugar" && !verdict.reduced.includes("sugar")) continue;
    if (mustCut === "fat" && !verdict.reduced.some((k) => k === "fat" || k === "saturatedFat")) continue;
    const candidate: Candidate = {
      food,
      name,
      source,
      family: familyOf(food),
      shapeSimilarity: shapeSimilarity(original, food),
      verdict,
      ...(confidence !== undefined ? { directConfidence: confidence } : {}),
    };
    // One card per name: keep the closest food ("nonfat greek yogurt" has several fdcIds).
    const prev = out.get(name);
    if (!prev || candidate.shapeSimilarity > prev.shapeSimilarity) out.set(name, candidate);
  }
  return [...out.values()];
}
