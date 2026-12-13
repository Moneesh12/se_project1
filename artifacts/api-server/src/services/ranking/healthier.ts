/**
 * The "healthier" bar a substitute must pass before it is ranked at all.
 *
 * Public standard, not our own scoring: the FDA allows a "reduced" or "less" claim
 * when a nutrient is at least 25% lower than in the reference food. So a swap counts
 * as healthier when, per 100 g:
 *   - at least one of calories, sugar, sodium, fat is ≥ 25% lower, and
 *   - none of them is meaningfully higher.
 * "Meaningful" is at least 2% of the FDA Daily Value (40 kcal, 1 g sugar, 46 mg
 * sodium, 1.56 g fat), so 0.2 g → 0.1 g sugar isn't a "50% cut" and +20 mg sodium
 * isn't "worse".
 *
 * A nutrient USDA didn't measure (null) is skipped, never read as 0.
 */
import type { NutritionRow } from "../ml-engine";

export const KEY_NUTRIENTS = ["calories", "sugar", "sodium", "fat"] as const;
export type KeyNutrient = (typeof KEY_NUTRIENTS)[number];

export const MEANINGFUL_CHANGE: Record<KeyNutrient, number> = {
  calories: 40,
  sugar: 1,
  sodium: 46,
  fat: 1.56,
};
export const FDA_REDUCED_FRACTION = 0.25;
/** A rise of more than 10% (and more than the meaningful amount) is "worse". */
export const WORSE_FRACTION = 0.1;

export interface HealthierVerdict {
  healthier: boolean;
  reduced: KeyNutrient[];
  worse: KeyNutrient[];
}

const known = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

export function healthierVerdict(orig: NutritionRow, sub: NutritionRow): HealthierVerdict {
  const reduced: KeyNutrient[] = [];
  const worse: KeyNutrient[] = [];
  for (const k of KEY_NUTRIENTS) {
    const o = orig[k];
    const s = sub[k];
    if (!known(o) || !known(s)) continue;
    if (o - s >= Math.max(FDA_REDUCED_FRACTION * o, MEANINGFUL_CHANGE[k])) reduced.push(k);
    if (s - o > Math.max(WORSE_FRACTION * o, MEANINGFUL_CHANGE[k])) worse.push(k);
  }
  return { healthier: reduced.length > 0 && worse.length === 0, reduced, worse };
}
