/**
 * The "healthier" bar a substitute must pass before it is ranked at all.
 *
 * Public standards, not our own scoring. Per 100 g, a swap counts as healthier when:
 *   - at least one nutrient to limit (calories, sugar, sodium, saturated fat) is ≥ 25%
 *     lower, FDA's bar for a "reduced"/"less" claim, OR fiber is meaningfully higher; and
 *   - no nutrient to limit is meaningfully higher, and fiber isn't meaningfully lower.
 *
 * Saturated fat, not total fat: FDA's updated "healthy" claim limits saturated fat,
 * sodium and added sugars, with no total-fat limit. With total fat, olive oil vs lard
 * (both 100% fat) looked "no better", and brown rice "worse" than white rice for 2 g of
 * fat. Total fat is only used when either food has no saturated-fat value.
 *
 * "Meaningful" is 2% of the FDA Daily Value (40 kcal, 1 g sugar, 46 mg sodium, 0.4 g
 * saturated fat, 1.56 g fat, 0.56 g fiber), so 0.2 g → 0.1 g sugar isn't a "50% cut".
 *
 * A rise is not "worse" while the substitute still meets FDA's "low" level for that
 * nutrient (low calorie, low sodium, low saturated fat; "sugar free" for sugar). Brown
 * rice has 0.4 g more saturated fat than white rice but is still a low-saturated-fat food.
 * FDA defines "low" per serving; we apply the same amounts per 100 g, which is stricter
 * for small servings and looser for large ones.
 *
 * A nutrient USDA didn't measure (null) is skipped, never read as 0.
 */
import type { NutritionRow } from "../ml-engine";

export type HealthRow = NutritionRow & { saturatedFat?: number | null; fiber?: number | null };

export type LimitNutrient = "calories" | "sugar" | "sodium" | "saturatedFat" | "fat";
export type KeyNutrient = LimitNutrient | "fiber";

export const MEANINGFUL_CHANGE: Record<KeyNutrient, number> = {
  calories: 40,
  sugar: 1,
  sodium: 46,
  saturatedFat: 0.4,
  fat: 1.56,
  fiber: 0.56,
};

/** FDA "low" levels (21 CFR 101.60–101.62), applied per 100 g. */
export const FDA_LOW_LEVEL: Partial<Record<LimitNutrient, number>> = {
  calories: 40,
  sodium: 140,
  saturatedFat: 1,
  sugar: 0.5,
};
export const FDA_REDUCED_FRACTION = 0.25;
/** A rise of more than 10% (and more than the meaningful amount) is "worse". */
export const WORSE_FRACTION = 0.1;

export interface HealthierVerdict {
  healthier: boolean;
  /** Nutrients to limit that dropped by FDA's 25%, plus "fiber" when fiber rose. */
  reduced: KeyNutrient[];
  worse: KeyNutrient[];
}

const known = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** Saturated fat when both foods report it, otherwise total fat. */
export function fatKey(orig: HealthRow, sub: HealthRow): "saturatedFat" | "fat" {
  return known(orig.saturatedFat) && known(sub.saturatedFat) ? "saturatedFat" : "fat";
}

export function healthierVerdict(orig: HealthRow, sub: HealthRow): HealthierVerdict {
  const reduced: KeyNutrient[] = [];
  const worse: KeyNutrient[] = [];
  for (const k of ["calories", "sugar", "sodium", fatKey(orig, sub)] as const) {
    const o = orig[k];
    const s = sub[k];
    if (!known(o) || !known(s)) continue;
    if (o - s >= Math.max(FDA_REDUCED_FRACTION * o, MEANINGFUL_CHANGE[k])) reduced.push(k);
    const stillLow = FDA_LOW_LEVEL[k] !== undefined && s <= FDA_LOW_LEVEL[k]!;
    if (s - o > Math.max(WORSE_FRACTION * o, MEANINGFUL_CHANGE[k]) && !stillLow) worse.push(k);
  }
  if (known(orig.fiber) && known(sub.fiber)) {
    const gain = sub.fiber - orig.fiber;
    const bar = Math.max(FDA_REDUCED_FRACTION * orig.fiber, MEANINGFUL_CHANGE.fiber);
    if (gain >= bar) reduced.push("fiber");
    if (-gain >= bar) worse.push("fiber");
  }
  return { healthier: reduced.length > 0 && worse.length === 0, reduced, worse };
}

/**
 * Plain-language facts for the nutrients only the healthier gate looks at (saturated fat,
 * fiber), quoting the USDA numbers per 100 g. The general explanation covers calories,
 * sugar and sodium; without these, "olive oil for lard" read as "a comparable profile".
 */
/**
 * A one-line reason led by the nutrient that decided the swap, when that is saturated
 * fat or fiber: "Canola oil has 46% less saturated fat than olive oil (7.4g vs 13.8g per 100g)."
 */
export function gateReason(subName: string, origName: string, orig: HealthRow, sub: HealthRow, verdict: HealthierVerdict): string | null {
  const name = subName.replace(/^./, (c) => c.toUpperCase());
  if (verdict.reduced.includes("saturatedFat") && known(orig.saturatedFat) && known(sub.saturatedFat)) {
    const pct = Math.round((1 - sub.saturatedFat / orig.saturatedFat) * 100);
    return `${name} has ${pct}% less saturated fat than ${origName} (${sub.saturatedFat.toFixed(1)}g vs ${orig.saturatedFat.toFixed(1)}g per 100g).`;
  }
  if (verdict.reduced.includes("fiber") && known(orig.fiber) && known(sub.fiber)) {
    return `${name} has ${(sub.fiber - orig.fiber).toFixed(1)}g more fiber than ${origName} (${sub.fiber.toFixed(1)}g vs ${orig.fiber.toFixed(1)}g per 100g).`;
  }
  return null;
}

export function gateFacts(orig: HealthRow, sub: HealthRow, verdict: HealthierVerdict): string[] {
  const facts: string[] = [];
  if (verdict.reduced.includes("saturatedFat") && known(orig.saturatedFat) && known(sub.saturatedFat)) {
    const pct = Math.round((1 - sub.saturatedFat / orig.saturatedFat) * 100);
    facts.push(`${pct}% less saturated fat (${sub.saturatedFat.toFixed(1)}g vs ${orig.saturatedFat.toFixed(1)}g per 100g)`);
  }
  if (verdict.reduced.includes("fiber") && known(orig.fiber) && known(sub.fiber)) {
    facts.push(`${(sub.fiber - orig.fiber).toFixed(1)}g more fiber (${sub.fiber.toFixed(1)}g vs ${orig.fiber.toFixed(1)}g per 100g)`);
  }
  return facts;
}
