/**
 * Loads the matching data, both files bundled with the API: every USDA food
 * (src/data/usda-foods.json, ~8k rows) and the reviewed table (reviewed-matches.json).
 */
import { z } from "zod";
import { logger } from "../../lib/logger";
import reviewedFile from "../../data/reviewed-matches.json";
import foodsFile from "../../data/usda-foods.json";
import { buildFoodIndex, matchKey, type FoodIndex, type FoodRecord } from "./match";

export const ReviewedMatchSchema = z.object({
  ingredient: z.string().min(1),
  fdcId: z.number().int().positive(),
  /** USDA's description, so a reviewer can read the entry without looking it up. */
  description: z.string().min(1),
  needs_review: z.boolean(),
  note: z.string().optional(),
});
export type ReviewedMatch = z.infer<typeof ReviewedMatchSchema>;

export const REVIEWED_MATCHES: ReviewedMatch[] = z
  .object({ entries: z.array(ReviewedMatchSchema) })
  .parse(reviewedFile).entries;

/**
 * Reviewed entries keyed by matchKey(ingredient). An entry whose fdcId is not in the
 * index, or whose description no longer matches USDA's, is skipped with a warning:
 * a stale entry must never silently point at another food.
 */
export function loadReviewedMatches(index: FoodIndex, entries: ReviewedMatch[] = REVIEWED_MATCHES): Map<string, number> {
  const map = new Map<string, number>();
  for (const e of entries) {
    const food = index.byId.get(e.fdcId);
    if (!food || food.description !== e.description) {
      logger.warn({ ingredient: e.ingredient, fdcId: e.fdcId }, "reviewed match skipped: fdcId missing or description changed");
      continue;
    }
    map.set(matchKey(e.ingredient), e.fdcId);
  }
  return map;
}

/** Not .nonnegative(): USDA gets carbs by subtraction, so a few foods are slightly below 0. */
const amount = z.number().finite().nullable();
/** One food per row, in the order scripts/importers/usda-foods.ts writes its columns. */
const FoodRowSchema = z.tuple([
  z.number().int().positive(), z.string(), z.string().min(1), z.string(), z.string(), z.string().min(1), z.boolean(),
  amount, amount, amount, amount, amount, amount, amount, amount,
]);
const FOOD_COLUMNS = [
  "fdc_id", "data_type", "description", "food_category", "category", "group_name", "generic",
  "calories", "protein", "carbs", "fat", "sugar", "sodium", "fiber", "saturated_fat",
];

/**
 * The foods ship with the code instead of living in the database: they are public data
 * that changes about once a year, and a deploy used to run on the old matcher until
 * someone remembered to import the table. Throws if the columns are not the expected
 * ones, so a reordered file can never swap, say, sugar and sodium.
 */
export function loadFoods(): FoodRecord[] {
  if (foodsFile.columns.join() !== FOOD_COLUMNS.join()) throw new Error("usda-foods.json: unexpected columns");
  return z.array(FoodRowSchema).parse(foodsFile.rows).map((r) => ({
    fdcId: r[0], dataType: r[1], description: r[2], foodCategory: r[3], category: r[4], groupName: r[5], generic: r[6],
    calories: r[7], protein: r[8], carbs: r[9], fat: r[10], sugar: r[11], sodium: r[12], fiber: r[13], saturatedFat: r[14],
  }));
}

export function loadFoodIndex(): FoodIndex {
  return buildFoodIndex(loadFoods());
}
