# Data sources and licences

Every number VitalSub shows must trace back to one of these sources. Values are never
invented. Draft values are marked `needs_review: true` until a person checks them.

| Data | Source | Licence | Where it lives |
|---|---|---|---|
| Nutrition per 100 g (calories, protein, carbs, fat, sugar, sodium) | USDA FoodData Central: SR Legacy (April 2018) and Foundation Foods | Public domain (CC0 1.0) | `nutrition` table, imported by `scripts/importers/usda.ts` |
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
