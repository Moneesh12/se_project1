/**
 * Loads the matching data: every USDA food from the usda_foods table (once, ~8k rows)
 * and the reviewed table from src/data/reviewed-matches.json.
 */
import { z } from "zod";
import { db, usdaFoodsTable } from "@workspace/db";
import { logger } from "../../lib/logger";
import reviewedFile from "../../data/reviewed-matches.json";
import { buildFoodIndex, matchKey, type FoodIndex } from "./match";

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

/** Null when the table is missing or empty (e.g. production before the import has run). */
export async function loadFoodIndex(): Promise<FoodIndex | null> {
  if (!db) return null;
  try {
    const rows = await db.select().from(usdaFoodsTable);
    return rows.length ? buildFoodIndex(rows) : null;
  } catch (err) {
    logger.warn({ err }, "usda_foods unavailable; using the legacy ingredient matcher");
    return null;
  }
}
