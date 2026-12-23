# Data sources and licences

Every number VitalSub shows must trace back to one of these sources. Values are never
invented. Draft values are marked `needs_review: true` until a person checks them.

| Data | Source | Licence | Where it lives |
|---|---|---|---|
| Nutrition per 100 g (calories, protein, carbs, fat, sugar, sodium) | USDA FoodData Central: SR Legacy (April 2018) and Foundation Foods | Public domain (CC0 1.0) | `nutrition` table, imported by `scripts/importers/usda.ts` |
| Per-food nutrition for ingredient matching (8,262 foods, 6,661 generic) | USDA FoodData Central: SR Legacy (April 2018) and Foundation Foods (April 2026) | Public domain (CC0 1.0) | `usda_foods` table, imported by `scripts/importers/usda-foods.ts` |
| Reviewed ingredient → USDA food mapping (223 names) | Picked by hand from USDA descriptions; `needs_review: true` | n/a (USDA ids) | `artifacts/api-server/src/data/reviewed-matches.json` |
| Household measures (grams per cup, tbsp, clove, medium onion, …) | USDA FoodData Central SR Legacy (April 2018), `food_portion.csv` | Public domain (CC0 1.0) | `artifacts/api-server/src/data/usda-portions.json`, built by `scripts/importers/usda-portions.ts` |
| Reviewed density / piece-weight entries | Each entry cites its own source | Per entry | `artifacts/api-server/src/data/density-table.json`, `piece-weights.json` |
| Flavor profiles | FlavorDB mapping | See `substitution_dataset/flavordb/` | `substitution_dataset/flavordb/ingredient_to_flavordb.json` |
| Brand picks | OpenFoodFacts | ODbL | `brand_cache` table (fetched at runtime) |

USDA FoodData Central data is published as public domain under CC0 1.0. USDA asks to
be credited as: *U.S. Department of Agriculture, Agricultural Research Service.
FoodData Central.* (fdc.nal.usda.gov).

## Rebuilding the USDA portion file

The USDA CSVs are large and gitignored. Download SR Legacy (CSV) from FoodData Central,
then run:

```bash
USDA_SR_DIR=/path/to/FoodData_Central_sr_legacy_food_csv_2018-04 pnpm --filter @workspace/scripts usda-portions
```

The output is deterministic (sorted by group and fdcId), so a rebuild from the same CSVs
gives a file with no diff.

## Adding a reviewed table entry

Add it to `density-table.json` (grams per US cup) or `piece-weights.json` (grams per
piece, optionally per size). Include a `source` that someone else can check, and keep
`needs_review: true` until a second person has checked it. Until then, the converter
labels results from that entry as *estimates*. See
`docs/decisions/0002-gram-conversion-sources.md`.

## Updating the per-food USDA data

The ingredient matcher reads `artifacts/api-server/src/data/usda-foods.json`, which is committed and
ships inside the API. There is nothing to import when you deploy. To update it for a new USDA release:

```bash
USDA_SR_DIR=/path/to/FoodData_Central_sr_legacy_food_csv_2018-04 \
USDA_FOUNDATION_DIR=/path/to/FoodData_Central_foundation_food_csv_2026-04-30 \
pnpm --filter @workspace/scripts usda-foods --file-only
```

Then run `pnpm eval`, because new USDA values can change the ranking. Without `--file-only` the script
also fills a `usda_foods` table (created if missing, upserted by fdcId). Only `pnpm eval:match` and
hand-written SQL use that table; the API doesn't.

## Adding a reviewed ingredient match

Add `{ ingredient, fdcId, description, needs_review: true, note? }` to `reviewed-matches.json`. Copy
`description` exactly from `usda-foods.json`: the server skips an entry whose description no longer matches,
so a changed USDA id can't silently point at a different food. Use `pnpm --filter @workspace/api-server
match --candidates "<name>"` to see the candidates. Then run `pnpm eval:match` and `pnpm eval`. See
`docs/decisions/0003-ingredient-matching.md`.
