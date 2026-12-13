import { logger } from "../lib/logger";
import {
  db,
  ingredientsTable,
  nutritionTable,
  substitutionsTable,
  feedbackTable,
} from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { normalizeIngredient } from "./normalizer";
import {
  type NutritionRow,
  type ScoringWeights,
  DEFAULT_SCORING_WEIGHTS,
  scoreSubstitute,
  healthImprovementScore,
} from "./ml-engine";
import {
  generateExplanation,
  generateNutritionalComparison,
} from "./explanation-engine";
import { generateFallbackSubstitute } from "./ai-engine";
import { flavorSimilarity } from "./flavor-engine";
import { loadFoodIndex, loadReviewedMatches } from "./matching/load";
import { matchFood, representativeFood, type FoodIndex, type FoodMatch, type FoodRecord } from "./matching/match";
import { generateCandidates, representatives } from "./ranking/candidates";
import { familyOf, groupIsOneKind, roleOf } from "./ranking/families";
import { gateFacts, gateReason } from "./ranking/healthier";

export interface ScoredSubstitute {
  name: string;
  score: number;
  reason: string;
  explanation: string;
  improvements: string[];
  nutrition: NutritionRow;
  estimatedOriginalNutrition?: NutritionRow;
  comparisonHighlights?: {
    original: { name: string; highlights: string[] };
    substitute: { name: string; highlights: string[] };
    improvementSummary: string;
  };
}

export interface IngredientAnalysis {
  name: string;
  normalizedName?: string;
  hasSubstitutes: boolean;
  substitutes: ScoredSubstitute[];
  originalNutrition: NutritionRow | null;
  isInvalid?: boolean;
}

export interface RecipeAnalysisResult {
  parsedIngredients: IngredientAnalysis[];
  originalNutritionTotal: NutritionRow;
  substitutedNutritionTotal: NutritionRow;
  substituteCount: number;
}

interface JoinedIngredient {
  name: string;
  canonicalName: string | null;
  category: string;
  functionalRole: string | null;
  ingredientId: number;
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  sugar: number | null;
  sodium: number | null;
}

const resolvedIngredientCache = new Map<string, JoinedIngredient | null>();

/**
 * How an ingredient name becomes nutrition (docs/decisions/0003-ingredient-matching.md):
 *   "usda"   — match ONE generic USDA food (reviewed table, then plainest lexical match),
 *              and give each candidate group its plainest food's nutrition;
 *   "usda-lexical" — the same without the reviewed table (eval only: shows how well
 *              the matcher does on names nobody has reviewed);
 *   "legacy" — the old substring search over name groups with averaged nutrition.
 * "usda" falls back to "legacy" when the usda_foods table is missing or empty, so a
 * deploy before the import has run behaves exactly as before.
 */
export type MatcherMode = "usda" | "usda-lexical" | "legacy";
let matcherMode: MatcherMode = process.env.INGREDIENT_MATCHER === "legacy" ? "legacy" : "usda";

/** For the eval harness: compare the two matchers in one process. */
export function setMatcherMode(mode: MatcherMode) {
  matcherMode = mode;
  invalidateSubstitutionCaches();
}

/**
 * How substitutes are found once the original is known
 * (docs/decisions/0004-ranking-from-usda-groups.md):
 *   "usda"   — real USDA foods from the same group or a compatible food family, kept only
 *              if healthier by the FDA 25% rule;
 *   "legacy" — name groups from the same category, regex roles and score tweaks.
 * "usda" needs the USDA matcher; without it (legacy matching) the legacy ranker runs.
 */
export type RankerMode = "usda" | "legacy";
let rankerMode: RankerMode = process.env.SUBSTITUTE_RANKER === "legacy" ? "legacy" : "usda";

export function setRankerMode(mode: RankerMode) {
  rankerMode = mode;
}

interface Matching {
  index: FoodIndex;
  reviewed: Map<string, number>;
}
let matchingPromise: Promise<Matching | null> | null = null;

function loadMatching(): Promise<Matching | null> {
  if (!matchingPromise) {
    matchingPromise = loadFoodIndex()
      .then((index) => (index ? { index, reviewed: loadReviewedMatches(index) } : null))
      .catch((err) => {
        matchingPromise = null;
        throw err;
      });
  }
  return matchingPromise;
}

async function activeMatching(): Promise<Matching | null> {
  if (matcherMode === "legacy") return null;
  const matching = await loadMatching();
  if (matching && matcherMode === "usda-lexical") return { index: matching.index, reviewed: new Map() };
  return matching;
}

/**
 * The whole ingredients table joined with nutrition, loaded in ONE query and kept
 * in memory. It is small (~1k rows), and looking candidates up here instead of one
 * SQL query per candidate removed hundreds of DB round trips per ingredient.
 * Rows keep the order the DB returned them in, because ties in ranking are broken
 * by that order and results must stay identical to the per-query version.
 */
let catalogPromise: Promise<JoinedIngredient[]> | null = null;

function getDbOrThrow() {
  if (!db) throw new Error("Database unavailable");
  return db;
}

function loadCatalog(): Promise<JoinedIngredient[]> {
  if (!catalogPromise) {
    const database = getDbOrThrow();
    catalogPromise = database
      .select({
        name: ingredientsTable.name,
        canonicalName: ingredientsTable.canonicalName,
        category: ingredientsTable.category,
        functionalRole: ingredientsTable.functionalRole,
        ingredientId: ingredientsTable.id,
        calories: nutritionTable.calories,
        protein: nutritionTable.protein,
        carbs: nutritionTable.carbs,
        fat: nutritionTable.fat,
        sugar: nutritionTable.sugar,
        sodium: nutritionTable.sodium,
      })
      .from(ingredientsTable)
      .leftJoin(nutritionTable, eq(nutritionTable.ingredientId, ingredientsTable.id))
      .then((rows) => rows as JoinedIngredient[])
      .catch((err) => {
        catalogPromise = null; // let the next request retry
        throw err;
      });
  }
  return catalogPromise;
}

/**
 * The catalog used for candidates and lookups. With the USDA matcher, each name group
 * carries the nutrition of its plainest generic food ("milk" = whole milk, not the
 * average of fluid, dry and condensed milk), and groups with no generic food at all
 * (chain restaurants, brands, ready meals) are dropped.
 */
let activeCatalogPromise: Promise<JoinedIngredient[]> | null = null;

function loadActiveCatalog(): Promise<JoinedIngredient[]> {
  if (!activeCatalogPromise) {
    activeCatalogPromise = Promise.all([loadCatalog(), activeMatching()])
      .then(([rows, matching]) => {
        if (!matching) return rows;
        const out: JoinedIngredient[] = [];
        for (const row of rows) {
          const food = representativeFood(row.name, matching.index);
          if (food) out.push({ ...row, canonicalName: food.description, ...nutritionOf(food) });
        }
        return out;
      })
      .catch((err) => {
        activeCatalogPromise = null;
        throw err;
      });
  }
  return activeCatalogPromise;
}

function nutritionOf(food: FoodRecord) {
  return {
    calories: food.calories,
    protein: food.protein,
    carbs: food.carbs,
    fat: food.fat,
    sugar: food.sugar,
    sodium: food.sodium,
  };
}

/** Load the catalog at startup so the first request doesn't pay for it. */
export async function warmSubstitutionCaches(): Promise<number> {
  const rows = (await loadActiveCatalog()).length;
  const matching = await activeMatching();
  if (matching) representatives(matching.index);
  return rows;
}

export function invalidateSubstitutionCaches() {
  resolvedIngredientCache.clear();
  lastMatches.clear();
  resolvedFoods.clear();
  catalogPromise = null;
  activeCatalogPromise = null;
}

/** SQL `LIKE '%key%'` in JS: `%` matches any run of characters and `_` any one character. */
function likeContains(text: string, key: string): boolean {
  const pattern = key
    .split("")
    .map((ch) => (ch === "%" ? ".*" : ch === "_" ? "." : ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
    .join("");
  return new RegExp(pattern, "s").test(text);
}

export function parseIngredients(recipeText: string): string[] {
  const parts = recipeText.split(",").map((s) => s.trim()).filter(Boolean);
  const names: string[] = [];
  for (const part of parts) {
    const cleaned = part
      .replace(/^\d+[\d./]*\s*/g, "")
      .replace(
        /^(cups?|tbsps?|tsps?|tablespoons?|teaspoons?|oz|ounces?|grams?|g|ml|pounds?|lbs?|liters?|l|pinch|dash|handful|cloves?|slices?|pieces?|sticks?|heads?|bunche?s?|sprigs?|stalks?|cans?|bottles?|jars?|packets?|bags?|boxes?|containers?)\s+/gi,
        ""
      )
      .replace(/\s*\(.*?\)\s*/g, " ")
      .trim()
      .toLowerCase();
    if (cleaned && cleaned.length > 1) names.push(cleaned);
  }
  return names;
}

function stripPlural(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.endsWith("ves")) return `${word.slice(0, -3)}f`;
  if (word.endsWith("s") && !word.endsWith("ss") && !word.endsWith("us")) return word.slice(0, -1);
  return word;
}

function normalizeSearchTerm(input: string): string {
  return stripPlural(
    input
      .toLowerCase()
      .replace(/[^\w\s%-]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function inferRole(name: string, category?: string | null): string {
  const text = `${name} ${category || ""}`.toLowerCase();
  if (/(stevia|sweetener|sugar|honey|syrup|molasses|monk fruit|fructose|sucralose|aspartame|candy|chocolate|dessert)/.test(text)) return "sweetener";
  if (/(milk|soymilk|soy milk|almond milk|oat milk|coconut milk|cream|yogurt|yoghurt|kefir)/.test(text)) return "dairy";
  if (/(butter|oil|ghee|margarine|shortening|lard|tallow)/.test(text)) return "fat";
  if (/(flour|starch|cornstarch|arrowroot|tapioca|bread|pasta|noodle|rice|cracker|tortilla|wrap)/.test(text)) return "thickener";
  if (/(salt|soy sauce|vinegar|seasoning|spice)/.test(text)) return "seasoning";
  return "other";
}

function isSameRootIngredient(originalName: string, candidateName: string): boolean {
  const orig = normalizeSearchTerm(originalName);
  const cand = normalizeSearchTerm(candidateName);
  if (orig === cand) return true;
  const TRIVIAL_WORDS = new Set(["oil", "powder", "extract", "cream", "liquid", "paste", "concentrate", "butter"]);
  const oWords = orig.split(" ");
  const cWords = cand.split(" ");
  if (cWords.length === oWords.length + 1 && cWords.slice(0, -1).join(" ") === orig && TRIVIAL_WORDS.has(cWords[cWords.length - 1])) return true;
  return false;
}

function isLikelySingleIngredientLabel(label: string): boolean {
  const t = normalizeSearchTerm(label);
  const tokenCount = t.split(" ").filter(Boolean).length;
  if (tokenCount > 5) return false;
  if (/(beverage|drink|candy|cookie|cake|frozen|prepared|commercial|dessert|bar|soup)/.test(t)) return false;
  return true;
}

function lexicalScore(term: string, candidate: JoinedIngredient): number {
  const t = normalizeSearchTerm(term);
  const name = normalizeSearchTerm(candidate.name);
  const canonical = normalizeSearchTerm(candidate.canonicalName || "");
  let score = 0;

  if (name === t || canonical === t) score += 200;
  if (name.startsWith(`${t} `) || name.startsWith(`${t},`)) score += 120;
  if (canonical.startsWith(`${t} `) || canonical.startsWith(`${t},`)) score += 100;
  if (name.includes(` ${t} `) || canonical.includes(` ${t} `)) score += 70;
  if (name.includes(t) || canonical.includes(t)) score += 40;

  if (/(commercial|prepared|frozen|candy|cookie|cake)/.test(canonical)) score -= 25;
  const tokenCount = name.split(" ").filter(Boolean).length;
  if (tokenCount > 4) score -= (tokenCount - 4) * 8;
  if (candidate.functionalRole) score += 5;
  return score;
}

function toNutrition(row: JoinedIngredient | null | undefined): NutritionRow {
  if (!row) return unknownNutrition();
  return {
    calories: row.calories,
    protein: row.protein,
    carbs: row.carbs,
    fat: row.fat,
    sugar: row.sugar,
    sodium: row.sodium,
  };
}

/** The last USDA match per resolver key, for the eval harness's match report. */
const lastMatches = new Map<string, FoodMatch>();
/** The USDA food behind each resolved name, for the USDA ranker. */
const resolvedFoods = new Map<string, FoodRecord | null>();
const usdaKey = (term: string, rawText?: string) => `usda:${rawText ?? ""}|${term}`;

/**
 * @param term the normalized name (normalizer.ts output)
 * @param rawText what the user typed, when known. The USDA matcher tries it first,
 *   because normalizing drops words that pick the food ("skim milk" → "milk").
 */
async function resolveIngredient(term: string, rawText?: string): Promise<JoinedIngredient | null> {
  const matching = await activeMatching();
  if (matching) return resolveWithUsda(term, rawText, matching);
  return resolveLegacy(term);
}

async function resolveWithUsda(term: string, rawText: string | undefined, matching: Matching): Promise<JoinedIngredient | null> {
  const key = usdaKey(term, rawText);
  if (resolvedIngredientCache.has(key)) return resolvedIngredientCache.get(key) ?? null;

  let match: FoodMatch = { food: null, method: "none", reason: "empty name" };
  for (const text of [...new Set([rawText, term].filter((t): t is string => Boolean(t?.trim())))]) {
    match = matchFood(text, matching.index, matching.reviewed);
    if (match.food) break;
  }
  lastMatches.set(key, match);
  resolvedFoods.set(key, match.food);

  let resolved: JoinedIngredient | null = null;
  if (match.food) {
    const food = match.food;
    const group = (await loadCatalog()).find((r) => r.name === food.groupName);
    resolved = {
      name: food.groupName,
      canonicalName: food.description,
      category: group?.category ?? food.category,
      functionalRole: group?.functionalRole ?? null,
      ingredientId: group?.ingredientId ?? 0,
      ...nutritionOf(food),
    };
  }
  resolvedIngredientCache.set(key, resolved);
  return resolved;
}

async function resolveLegacy(term: string): Promise<JoinedIngredient | null> {
  const key = normalizeSearchTerm(term);
  if (!key) return null;
  if (resolvedIngredientCache.has(key)) return resolvedIngredientCache.get(key) ?? null;

  // Same rule the old per-term SQL query used: exact or substring match on the name
  // or canonical name, first 250 matches, then the best lexical score wins.
  const catalog = await loadCatalog();
  const rows: JoinedIngredient[] = [];
  for (const row of catalog) {
    const name = row.name.toLowerCase();
    const canonical = (row.canonicalName ?? "").toLowerCase();
    if (name === key || canonical === key || likeContains(name, key) || likeContains(canonical, key)) {
      rows.push(row);
      if (rows.length === 250) break;
    }
  }

  if (rows.length === 0) {
    resolvedIngredientCache.set(key, null);
    return null;
  }

  const best = rows
    .map((r) => ({ row: r as JoinedIngredient, score: lexicalScore(key, r as JoinedIngredient) }))
    .sort((a, b) => b.score - a.score)[0]?.row ?? null;

  resolvedIngredientCache.set(key, best);
  return best;
}

/**
 * Average rating per substitute for one ingredient, in ONE grouped query
 * (it used to be one query per candidate). Keys are lowercased substitute names.
 * On any error the ranking carries on without feedback, as before.
 */
async function getFeedbackRatings(ingredient: string): Promise<Map<string, number>> {
  const ratings = new Map<string, number>();
  if (!db) return ratings;
  try {
    const rows = await db
      .select({
        substitute: sql<string>`lower(${feedbackTable.substitute})`,
        avgRating: sql<number>`AVG(${feedbackTable.rating})`,
      })
      .from(feedbackTable)
      .where(sql`lower(${feedbackTable.ingredient}) = lower(${ingredient})`)
      .groupBy(sql`lower(${feedbackTable.substitute})`);
    for (const row of rows) {
      if (row.avgRating !== null && row.avgRating !== undefined) ratings.set(row.substitute, Number(row.avgRating));
    }
  } catch {
    // feedback is optional
  }
  return ratings;
}

function roleCompatible(origRole: string, subRole: string): boolean {
  if (origRole === "other") return true;
  if (origRole === "sweetener") return subRole === "sweetener";
  if (origRole === "dairy") return subRole === "dairy";
  if (origRole === "fat") return subRole === "fat" || subRole === "dairy";
  if (origRole === "thickener") return subRole === "thickener";
  if (origRole === "seasoning") return subRole === "seasoning";
  return subRole === origRole;
}

function clearlyUnhealthySwap(orig: NutritionRow, sub: NutritionRow, role: string): boolean {
  const oCal = orig.calories ?? 0;
  const oSug = orig.sugar ?? 0;
  const oSod = orig.sodium ?? 0;
  const sCal = sub.calories ?? 0;
  const sSug = sub.sugar ?? 0;
  const sSod = sub.sodium ?? 0;

  if (role === "sweetener" && sSug > oSug + 1) return true;
  if (role === "fat" && sCal > oCal * 1.35 && sSug > oSug + 2) return true;
  if (sCal > oCal * 1.5 && sSug > oSug + 4 && sSod > oSod * 1.5) return true;
  return false;
}

function adjustRoleScore(
  baseScore: number,
  origRole: string,
  subRole: string,
  subName: string,
  origNut: NutritionRow,
  subNut: NutritionRow
): number {
  let score = baseScore;
  const lowerName = subName.toLowerCase();
  const subSugar = subNut.sugar ?? 0;
  const subCalories = subNut.calories ?? 0;
  const origSodium = origNut.sodium ?? 0;
  const subSodium = subNut.sodium ?? 0;

  if (origRole === "sweetener") {
    if (/(sausage|garlic|chicken|beef|fish|wine|beer|juice|smoothie|drink)/.test(lowerName)) score -= 60;
    if (/(stevia|monk fruit|sucralose|aspartame|sweetener)/.test(lowerName)) score += 35;
    if (subSugar <= 1 && subCalories <= 20) score += 25;
    if (/(syrup|honey|sugar)/.test(lowerName) && subSugar > 20) score -= 18;
    if (subSugar > 30 || subCalories > 250) score -= 35;
  }

  if (origRole === "fat") {
    if (subRole === "fat" || subRole === "dairy") score += 12;
    if (/(margarine|spread|shortening)/.test(lowerName)) score -= 12;
    if (subSodium > origSodium * 1.2) score -= 10;
    const subFat = subNut.fat ?? 0;
    if (subFat < 10) score -= 35;
    else if (subFat < 30) score -= 15;
  }

  if (origRole === "dairy") {
    if (/(milk|soymilk|soy milk|almond milk|oat milk|coconut milk|rice milk|yogurt|kefir)/.test(lowerName)) {
      score += 10;
    }
    if (/(wine|beer|sauce)/.test(lowerName)) score -= 25;
  }

  if (score < 0) return 0;
  if (score > 100) return 100;
  return Math.round(score);
}

/**
 * Knobs for the eval harness (`pnpm eval`). Production always uses the defaults,
 * so the API behaves exactly as before these options existed.
 */
export interface RankOptions {
  weights?: Readonly<ScoringWeights>;
  useFeedback?: boolean;      // false = skip the feedback lookup (rating treated as unknown)
  useFlavor?: boolean;        // false = flavor similarity treated as 0
  allowLlmFallback?: boolean; // false = never call the paid LLM; use the placeholder instead
  timings?: StageTimings;     // if given, milliseconds per pipeline stage are added here
  rawName?: string;           // what the user typed; the USDA matcher tries it before the normalized name
}

/** Milliseconds per pipeline stage (normalize, candidates, score, explain, fallback). */
export type StageTimings = Record<string, number>;

function addStage(timings: StageTimings | undefined, stage: string, ms: number) {
  if (timings) timings[stage] = (timings[stage] ?? 0) + ms;
}

/** Extra facts about one ranking run, used only by the eval harness. */
export interface RankDiagnostics {
  originalName: string | null; // DB ingredient the query resolved to (null = not found)
  origRole: string;
  origNutrition: NutritionRow;
  candidateCount: number;      // candidates considered before filtering
  usedFallback: boolean;       // no candidate survived ranking, so the fallback path ran
  subRoles: Record<string, string>; // substitute name (lowercase) -> inferred role
  /** "usda" when the original was matched to a USDA food and ranked from USDA data. */
  source?: "usda" | "legacy";
}

async function rankSubstitutes(
  origName: string,
  opts: RankOptions = {},
): Promise<{ substitutes: ScoredSubstitute[]; diagnostics: RankDiagnostics }> {
  const weights = opts.weights ?? DEFAULT_SCORING_WEIGHTS;
  const useFeedback = opts.useFeedback ?? true;
  const useFlavor = opts.useFlavor ?? true;
  const allowLlmFallback = opts.allowLlmFallback ?? true;
  const timings = opts.timings;
  const candidatesStart = performance.now();

  const database = getDbOrThrow();
  const original = await resolveIngredient(origName, opts.rawName);
  const matching = rankerMode === "usda" ? await activeMatching() : null;
  const originalFood = matching ? resolvedFoods.get(usdaKey(origName, opts.rawName)) ?? null : null;
  if (matching && originalFood) {
    return rankFromUsda(origName, originalFood, matching, opts, candidatesStart);
  }
  const origNut = toNutrition(original);
  const origRole = inferRole(origName, original?.category);
  const subRoles: Record<string, string> = {};

  const directRows = await database
    .select({
      substitute: substitutionsTable.substituteIngredient,
      confidence: substitutionsTable.confidence,
    })
    .from(substitutionsTable)
    .where(sql`lower(${substitutionsTable.originalIngredient}) = lower(${origName})`)
    .limit(150);

  const candidateTerms = new Map<string, { reason: string; isDirect: boolean; confidence?: number }>();
  for (const row of directRows) {
    const t = normalizeSearchTerm(row.substitute);
    if (!t || t === normalizeSearchTerm(origName)) continue;
    if (!candidateTerms.has(t)) {
      candidateTerms.set(t, {
        reason: "Verified direct substitution from dataset",
        isDirect: true,
        confidence: row.confidence ?? 0.5,
      });
    }
  }

  if (original) {
    // Same rule as the old SQL: same category, or same (non-null) functional role; first 250.
    const catalog = await loadActiveCatalog();
    const neighborRows: JoinedIngredient[] = [];
    for (const row of catalog) {
      const sameCategory = row.category === original.category;
      const sameRole = row.functionalRole !== null && row.functionalRole === original.functionalRole;
      if (sameCategory || sameRole) {
        neighborRows.push(row);
        if (neighborRows.length === 250) break;
      }
    }
    for (const row of neighborRows) {
      const t = normalizeSearchTerm(row.name);
      if (!t || t === normalizeSearchTerm(origName)) continue;
      if (!candidateTerms.has(t)) {
        candidateTerms.set(t, {
          reason: "Category/role neighbor from USDA data",
          isDirect: false,
        });
      }
    }
  }

  const feedbackRatings = useFeedback ? await getFeedbackRatings(origName) : new Map<string, number>();
  addStage(timings, "candidates", performance.now() - candidatesStart);

  const scoreStart = performance.now();
  let explainMs = 0;
  const scoredByName = new Map<string, ScoredSubstitute>();
  for (const [term, meta] of candidateTerms.entries()) {
    if (!isLikelySingleIngredientLabel(term)) continue;
    const resolved = await resolveIngredient(term);
    if (!resolved) continue;
    if (!isLikelySingleIngredientLabel(resolved.name) && !isLikelySingleIngredientLabel(resolved.canonicalName || "")) continue;
    if (normalizeSearchTerm(resolved.name) === normalizeSearchTerm(original?.name || origName)) continue;
    if (isSameRootIngredient(original?.name || origName, resolved.name)) continue;
    if (origRole === "fat" && /(peanut|almond|cashew|walnut|pecan|hazelnut|macadamia|sunflower|sesame|pumpkin|nut|seed)\s+butter/i.test(resolved.name)) continue;

    const subRole = inferRole(resolved.name, resolved.category);
    if (!roleCompatible(origRole, subRole)) continue;

    const subNut = toNutrition(resolved);

    if (origRole === "sweetener") {
      const sweetLabel = `${resolved.name} ${resolved.canonicalName || ""}`.toLowerCase();
      if (!/(stevia|monk|sweetener|sugar|syrup|honey|fructose|agave|molasses|jaggery|sucralose|aspartame)/.test(sweetLabel)) {
        continue;
      }
      if (/(sausage|chicken|beef|fish|garlic|wine|beer|juice|smoothie|drink)/.test(sweetLabel)) {
        continue;
      }
      if ((subNut.sugar ?? 0) > 30 || (subNut.calories ?? 0) > 250) {
        continue;
      }
    }

    if (clearlyUnhealthySwap(origNut, subNut, origRole)) continue;

    const healthScore = healthImprovementScore(origNut, subNut);
    if (healthScore < 0.35 && meta.isDirect && origRole !== subRole) continue;

    const fbRating = feedbackRatings.get(resolved.name.toLowerCase()) ?? null;
    const flavorSim = useFlavor ? await flavorSimilarity(origName, resolved.name) : 0;
    const baseScore = scoreSubstitute({
      weights,
      origNut,
      subNut,
      origRole,
      subRole,
      origCategory: original?.category ?? "",
      subCategory: resolved.category ?? "",
      feedbackRating: fbRating,
      isDirect: meta.isDirect,
      confidence: meta.confidence,
      flavorSimilarity: flavorSim,
    });
    const score = adjustRoleScore(baseScore, origRole, subRole, resolved.name, origNut, subNut);

    const explainStart = performance.now();
    const explanation = generateExplanation(
      origName,
      resolved.name,
      origNut,
      subNut,
      origRole,
      meta.reason,
      flavorSim,
    );
    const comparison = generateNutritionalComparison(origName, resolved.name, origNut, subNut);
    explainMs += performance.now() - explainStart;

    const candidate: ScoredSubstitute = {
      name: resolved.name,
      score,
      reason: explanation.reason,
      explanation: explanation.explanation,
      improvements: explanation.improvements,
      nutrition: subNut,
      comparisonHighlights: comparison,
    };

    const existing = scoredByName.get(candidate.name.toLowerCase());
    if (!existing || candidate.score > existing.score) {
      scoredByName.set(candidate.name.toLowerCase(), candidate);
      subRoles[candidate.name.toLowerCase()] = subRole;
    }
  }

  const scored = Array.from(scoredByName.values());
  scored.sort((a, b) => b.score - a.score);
  addStage(timings, "score", performance.now() - scoreStart - explainMs);
  addStage(timings, "explain", explainMs);

  const diagnostics: RankDiagnostics = {
    originalName: original?.name ?? null,
    origRole,
    origNutrition: origNut,
    candidateCount: candidateTerms.size,
    usedFallback: scored.length === 0,
    subRoles,
  };

  if (scored.length === 0) {
    const fallbackStart = performance.now();
    const geminiResult = allowLlmFallback ? await generateFallbackSubstitute(origName) : null;
    addStage(timings, "fallback", performance.now() - fallbackStart);
    if (geminiResult && (geminiResult as any).nonFood) {
      scored.push({
        name: `__invalid__`,
        score: 0,
        reason: "",
        explanation: "",
        improvements: [],
        nutrition: {},
      });
      return { substitutes: scored, diagnostics };
    }
    if (geminiResult) {
      const normalizedSub = await normalizeIngredient(geminiResult.name);
      const subResolved = await resolveIngredient(normalizedSub);

      const aiOrigNut = geminiResult.originalNutrition;
      const aiSubNut = geminiResult.substituteNutrition;
      const hasAiNutrition = aiSubNut && (aiSubNut.calories !== undefined || aiSubNut.sugar !== undefined);

      const effectiveOrigNut = aiOrigNut && (aiOrigNut.calories !== undefined || aiOrigNut.sugar !== undefined)
        ? { calories: aiOrigNut.calories ?? 0, protein: aiOrigNut.protein ?? 0, carbs: aiOrigNut.carbs ?? 0, fat: aiOrigNut.fat ?? 0, sugar: aiOrigNut.sugar ?? 0, sodium: aiOrigNut.sodium ?? 0 }
        : origNut;

      const subNut = subResolved
        ? toNutrition(subResolved)
        : hasAiNutrition
          ? { calories: aiSubNut!.calories ?? 0, protein: aiSubNut!.protein ?? 0, carbs: aiSubNut!.carbs ?? 0, fat: aiSubNut!.fat ?? 0, sugar: aiSubNut!.sugar ?? 0, sodium: aiSubNut!.sodium ?? 0 }
          : origNut;

      const comparison = generateNutritionalComparison(
        origName,
        subResolved?.name || geminiResult.name,
        effectiveOrigNut,
        subNut,
      );

      scored.push({
        name: geminiResult.name,
        score: geminiResult.score,
        reason: `AI-suggested: ${geminiResult.reason}`,
        explanation: geminiResult.explanation,
        improvements: geminiResult.improvements,
        nutrition: subNut,
        estimatedOriginalNutrition: effectiveOrigNut,
        comparisonHighlights: comparison,
      });
    } else {
      scored.push({
        name: `Any ${origRole} alternative`,
        score: 50,
        reason: `No healthy substitute found for "${origName}" in current data coverage.`,
        explanation: `We could not find a strong healthy substitute for "${origName}". Try another ingredient variant or expand dataset coverage.`,
        improvements: [],
        nutrition: {},
      });
    }
  }

  return { substitutes: scored.slice(0, 6), diagnostics };
}

/**
 * The USDA ranker: candidates are real generic USDA foods (ranking/candidates.ts), every
 * one already healthier by the FDA 25% rule; the composite score orders them.
 * If none qualifies, the answer is honest: no healthier swap (no LLM call, because the
 * ingredient is known and the data says nothing healthier fits).
 */
async function rankFromUsda(
  origName: string,
  originalFood: FoodRecord,
  matching: Matching,
  opts: RankOptions,
  candidatesStart: number,
): Promise<{ substitutes: ScoredSubstitute[]; diagnostics: RankDiagnostics }> {
  const weights = opts.weights ?? DEFAULT_SCORING_WEIGHTS;
  const useFeedback = opts.useFeedback ?? true;
  const useFlavor = opts.useFlavor ?? true;
  const timings = opts.timings;

  const directRows = await getDbOrThrow()
    .select({ substitute: substitutionsTable.substituteIngredient, confidence: substitutionsTable.confidence })
    .from(substitutionsTable)
    .where(sql`lower(${substitutionsTable.originalIngredient}) = lower(${origName})`)
    .limit(150);
  const direct: { food: FoodRecord; confidence: number }[] = [];
  for (const row of directRows) {
    const m = matchFood(row.substitute, matching.index, matching.reviewed);
    if (m.food) direct.push({ food: m.food, confidence: row.confidence ?? 0.5 });
  }

  const candidates = generateCandidates({
    original: originalFood,
    queryText: opts.rawName ?? origName,
    index: matching.index,
    direct,
  });
  const feedbackRatings = useFeedback ? await getFeedbackRatings(origName) : new Map<string, number>();
  addStage(timings, "candidates", performance.now() - candidatesStart);

  const origNut = nutritionOf(originalFood);
  const origFamily = familyOf(originalFood);
  const origRole = roleOf(origFamily);
  const subRoles: Record<string, string> = {};

  const scoreStart = performance.now();
  let explainMs = 0;
  const scored: ScoredSubstitute[] = [];
  for (const c of candidates) {
    const subNut = nutritionOf(c.food);
    // The same kind of food: a lighter version ("Milk, nonfat"), or another food in the
    // original's USDA group when that group is one kind of food (brown rice for white rice,
    // whole-wheat bread for white bread; not "Sauce, …" or "Beef, …").
    const sameKind =
      c.source === "variant" ||
      (c.food.groupName === originalFood.groupName && groupIsOneKind(originalFood.groupName, origFamily));
    const subRole = roleOf(c.family);
    const flavorSim = useFlavor ? await flavorSimilarity(origName, c.name) : 0;
    const score = scoreSubstitute({
      weights,
      origNut,
      subNut,
      origRole,
      subRole,
      origCategory: originalFood.foodCategory ?? "",
      subCategory: c.food.foodCategory ?? "",
      feedbackRating: feedbackRatings.get(c.name.toLowerCase()) ?? null,
      isDirect: c.source === "direct",
      confidence: c.directConfidence,
      flavorSimilarity: flavorSim,
      isSameFood: sameKind,
    });
    const reason =
      c.source === "variant" ? `A lighter version of the same food (USDA: ${c.food.description})`
      : sameKind ? `A healthier kind of the same food (USDA: ${c.food.description})`
      : c.source === "direct" ? `Verified direct substitution from dataset (USDA: ${c.food.description})`
      : `Similar ${subRole} from USDA data (USDA: ${c.food.description})`;

    const explainStart = performance.now();
    const explanation = generateExplanation(origName, c.name, origNut, subNut, origRole, reason, flavorSim);
    const comparison = generateNutritionalComparison(origName, c.name, origNut, subNut);
    // Saturated fat and fiber decide some swaps (olive oil for lard, brown rice for white
    // rice) but the general explanation doesn't cover them, so say them here.
    const facts = gateFacts(originalFood, c.food, c.verdict);
    // Lead with saturated fat or fiber only when calories/sugar/sodium gave no real reason.
    const generalReasonIsWeak = !/lower sugar|fewer calories|lower sodium/.test(explanation.reason);
    const factReason = generalReasonIsWeak ? gateReason(c.name, origName, originalFood, c.food, c.verdict) : null;
    explainMs += performance.now() - explainStart;

    scored.push({
      name: c.name,
      score,
      reason: factReason ?? explanation.reason,
      explanation: facts.length ? `${explanation.explanation} Also: ${facts.join("; ")}.` : explanation.explanation,
      improvements: [...explanation.improvements, ...facts],
      nutrition: subNut,
      comparisonHighlights: comparison,
    });
    subRoles[c.name.toLowerCase()] = subRole;
  }
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  addStage(timings, "score", performance.now() - scoreStart - explainMs);
  addStage(timings, "explain", explainMs);

  const diagnostics: RankDiagnostics = {
    originalName: originalFood.groupName,
    origRole,
    origNutrition: origNut,
    candidateCount: candidates.length,
    usedFallback: scored.length === 0,
    subRoles,
    source: "usda",
  };
  if (scored.length === 0) {
    scored.push({
      name: `Any ${origRole} alternative`,
      score: 50,
      reason: `No healthier swap for "${origName}" in USDA data.`,
      explanation: `Nothing in USDA data that cooks like "${origName}" is at least 25% lower in calories, sugar, sodium or saturated fat, or meaningfully higher in fiber, without making another of them worse. Using less of it is the simplest change.`,
      improvements: [],
      nutrition: {},
    });
  }
  return { substitutes: scored.slice(0, 6), diagnostics };
}

/**
 * @param timings optional; if given, milliseconds per pipeline stage (summed over all
 *   ingredients) are added to it, so the route can log them. The response is unchanged.
 */
export async function analyzeRecipe(recipeText: string, timings?: StageTimings): Promise<RecipeAnalysisResult> {
  const rawIngredients = parseIngredients(recipeText);
  if (rawIngredients.length === 0) {
    throw new Error("Could not parse any ingredients from the recipe text.");
  }

  const normalizeStart = performance.now();
  const normalizedIngredients = await Promise.all(rawIngredients.map((raw) => normalizeIngredient(raw)));
  addStage(timings, "normalize", performance.now() - normalizeStart);
  let originalTotal = zeroNutrition();
  let substitutedTotal = zeroNutrition();
  const results: IngredientAnalysis[] = [];

  for (let i = 0; i < normalizedIngredients.length; i++) {
    const normalized = normalizedIngredients[i];
    const raw = rawIngredients[i];

    try {
      const original = await resolveIngredient(normalized, raw);
      const { substitutes, diagnostics } = await rankSubstitutes(normalized, { timings, rawName: raw });
      // Same source as the substitutes: when the USDA matcher found the food, compare
      // against that food, not the legacy catalog row (which could be a different food).
      const origNut = diagnostics.source === "usda" ? diagnostics.origNutrition : toNutrition(original);
      const isInvalid = substitutes.length > 0 && substitutes[0].name === "__invalid__";
      const hasSubstitutes = substitutes.length > 0 && !substitutes[0].name.startsWith("Any ") && !isInvalid;

      const effectiveOrigNut = (!original && hasSubstitutes && substitutes[0].estimatedOriginalNutrition)
        ? substitutes[0].estimatedOriginalNutrition
        : origNut;

      const subNut = hasSubstitutes ? substitutes[0].nutrition : effectiveOrigNut;
      [originalTotal, substitutedTotal] = addComparable(originalTotal, substitutedTotal, effectiveOrigNut, subNut);

      results.push({
        name: raw,
        normalizedName: normalized !== raw ? normalized : undefined,
        hasSubstitutes,
        substitutes: isInvalid ? [] : substitutes,
        originalNutrition: effectiveOrigNut,
        ...(isInvalid ? { isInvalid: true } : {}),
      });
    } catch (err) {
      logger.error({ err, ingredient: raw, normalized }, "analyzeRecipe ingredient failure");
      results.push({
        name: raw,
        normalizedName: normalized !== raw ? normalized : undefined,
        hasSubstitutes: false,
        substitutes: [],
        originalNutrition: unknownNutrition(),
        isInvalid: true,
      });
    }
  }

  return {
    parsedIngredients: results,
    originalNutritionTotal: originalTotal,
    substitutedNutritionTotal: substitutedTotal,
    substituteCount: results.filter((r) => r.hasSubstitutes).length,
  };
}

export async function getSubstitutesForIngredient(rawName: string): Promise<ScoredSubstitute[]> {
  const normalized = await normalizeIngredient(rawName);
  return (await rankSubstitutes(normalized, { rawName })).substitutes;
}

/**
 * The database name an ingredient's nutrition is stored under ("brown sugar" → "sugar"),
 * by the same normalize + resolve path /analyze-recipe uses. Null if it doesn't resolve.
 * The gram converter picks its USDA food inside this group (see quantities/to-grams.ts).
 */
export async function resolveIngredientGroup(rawName: string): Promise<string | null> {
  const normalized = await normalizeIngredient(rawName);
  const row = await resolveIngredient(normalized, rawName);
  return row?.name ?? null;
}

/**
 * For the match eval: the food (or group) an ingredient name resolves to, by the
 * same path /analyze-recipe uses, plus how the USDA matcher chose it.
 */
export async function explainIngredientMatch(rawName: string): Promise<{
  normalized: string;
  group: string | null;
  description: string | null;
  fdcId: number | null;
  method: string;
  reason: string;
  nutrition: NutritionRow;
}> {
  const normalized = await normalizeIngredient(rawName);
  const row = await resolveIngredient(normalized, rawName);
  const match = lastMatches.get(`usda:${rawName}|${normalized}`);
  return {
    normalized,
    group: row?.name ?? null,
    description: row?.canonicalName ?? null,
    fdcId: match?.food?.fdcId ?? null,
    method: match ? match.method : row ? "legacy" : "none",
    reason: match?.reason ?? (row ? "legacy substring search over name groups (averaged nutrition)" : "not found"),
    nutrition: toNutrition(row),
  };
}

/** For the eval harness: is this DB session read-only, and which Neon branch is it on? */
export async function getDbSessionInfo(): Promise<{ readOnly: boolean; neonBranch: string | null }> {
  const database = getDbOrThrow();
  const result = await database.execute(
    sql`SELECT current_setting('default_transaction_read_only') AS ro, current_setting('neon.branch_id', true) AS branch`,
  );
  const row = result.rows[0] as { ro?: string; branch?: string | null } | undefined;
  return { readOnly: row?.ro === "on", neonBranch: row?.branch || null };
}

/**
 * Same path as one ingredient of /analyze-recipe (normalize, then rank), plus
 * diagnostics. Used by the eval harness so it scores the real pipeline, not a copy.
 */
export async function rankIngredientForEval(
  rawName: string,
  opts: RankOptions = {},
): Promise<{ normalized: string; substitutes: ScoredSubstitute[]; diagnostics: RankDiagnostics }> {
  const normalized = await normalizeIngredient(rawName);
  const { substitutes, diagnostics } = await rankSubstitutes(normalized, { rawName, ...opts });
  return { normalized, substitutes, diagnostics };
}

function zeroNutrition() {
  return { calories: 0, protein: 0, carbs: 0, fat: 0, sugar: 0, sodium: 0 };
}

/** No data: every value null, so the UI says "unknown" instead of showing 0. */
function unknownNutrition(): NutritionRow {
  return { calories: null, protein: null, carbs: null, fat: null, sugar: null, sodium: null };
}

type NutritionTotal = ReturnType<typeof zeroNutrition>;
const TOTAL_KEYS = ["calories", "protein", "carbs", "fat", "sugar", "sodium"] as const;

/**
 * Adds one ingredient to the before and after totals, nutrient by nutrient, only when
 * both sides know that nutrient. Adding a known value on one side and "unknown = 0" on
 * the other would make the swap look better (or worse) than it is.
 */
export function addComparable(
  origTotal: NutritionTotal,
  subTotal: NutritionTotal,
  orig: NutritionRow,
  sub: NutritionRow,
): [NutritionTotal, NutritionTotal] {
  const o = { ...origTotal };
  const s = { ...subTotal };
  for (const k of TOTAL_KEYS) {
    const ov = orig[k];
    const sv = sub[k];
    if (typeof ov !== "number" || typeof sv !== "number") continue;
    o[k] += ov;
    s[k] += sv;
  }
  return [o, s];
}
