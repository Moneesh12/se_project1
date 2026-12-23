# ADR 0003: How an ingredient name becomes one USDA food

- Status: accepted (Phase 3a.5, 2026-12-13); embedding fallback not built yet
- Code: `artifacts/api-server/src/services/matching/` (`match.ts`, `food-text.ts`, `load.ts`),
  `src/data/reviewed-matches.json`, `scripts/importers/usda-foods.ts`,
  `resolveIngredient` in `substitution-engine.ts`, `isSafeAlias` in `normalizer.ts`
- Measured with: `pnpm eval:match` and `pnpm eval` (numbers in `docs/EVAL.md`)

## Context

Every number after the lookup (nutrition, the "healthier" check, candidates) depends on
matching the user's word to the right food. The Phase 1 eval showed this was the biggest
problem. Only 42% of the 62 eval ingredients landed in the right food group, and the
failures fall into five kinds:

1. **Ranking prefers longer names.** The substring search scored "honey roll sausage"
   above an exact "honey". It also gave "hot dog" → "pickle relish, hot dog" and
   "eggs" → "egg custard".
2. **Restaurant and brand rows.** "white bread" → a SUBWAY sandwich, "crackers" →
   CRACKER BARREL steak fries, "flour tortilla" → MISSION FOODS.
3. **Averaged nutrition.** The `ingredients` table groups foods by the first part of the
   USDA name and averages their nutrition. So "milk" mixed fluid, dry and condensed milk,
   and "oil" included seal oil.
4. **Wrong aliases.** The DB alias table (from a fuzzy FlavorDB mapping) turned "maple
   syrup" into "apple syrup", "cornflour" into "acorn flour" and "chipotle powder" into
   "achiote powder". The static alias map turned vegetable, canola, peanut and sunflower
   oil into olive oil.
5. **No match at all.** Olive oil, cheddar, white rice, ketchup and others matched
   nothing.

## Decision

### Match one food, not a name group

`scripts/importers/usda-foods.ts` imports every SR Legacy and Foundation food into a new
`usda_foods` table: 8,262 foods, each with its own nutrition. Lookups only consider
**generic** foods (6,661). These are excluded:

- the categories Fast Foods, Restaurant Foods, "Meals, Entrees, and Side Dishes", Baby
  Foods, American Indian/Alaska Native Foods and branded products;
- any description with an all-caps brand word ("KFC, …", "SILK Plain, soymilk",
  "Margarine-like spread, BENECOL"). USDA's own acronyms (USDA, NFS, BBQ) don't count.

Nutrition values that USDA leaves blank stay `null`, never 0.

### Order of lookup

1. **Reviewed table** (`reviewed-matches.json`, 223 common ingredients). Each entry is
   one fdcId plus the USDA description it must still have; an entry whose description no
   longer matches is skipped with a warning. All entries are `needs_review: true` until a
   person checks them. Some choices are judgement calls and say so in a `note`: plain
   "milk" is whole milk, "vegetable oil" is soybean oil, "chocolate chips" is semisweet
   chocolate (USDA has no chips entry).
2. **Lexical match over generic foods.** The food must be *named* after the ingredient:
   - every word the user typed appears in the first two parts of the USDA description
     ("Cheese, mozzarella, …"), or in a bracketed synonym ("Butter, clarified butter
     (ghee)");
   - the first part must be the ingredient itself or a category. "Pickle relish, hot dog"
     is relish, not a hot dog. Categories are found from the data: a first part USDA
     uses for 5 or more kinds (Cheese, Oil, Milk, …).

   Among the foods named after the ingredient, the plainest wins. That means the most
   matched words, then the fewest extra words in the head. Extra words are weighted:
   processed words ("dried", "canned", "imitation") count 3, variants ("nonfat",
   "light", "flavored") count 2, neutral words ("raw", "fresh", "whole") count 0. After
   that, a food with all six nutrients wins, then the lowest fdcId.
3. **No match.** The answer is `none`, and the engine then behaves as before for an
   unknown ingredient. Jaggery, paneer, garam masala and garlic salt have no USDA food,
   and we say so rather than pick a near miss.

The user's raw text is tried before the normalized name, because normalizing drops words
that pick the food ("skim milk" → "milk").

### Candidates use real foods too

Each candidate name group now carries the nutrition of its plainest generic food, chosen
by the same rules, instead of the group average. Groups with no generic food at all
(chain restaurants, brands, ready meals) are dropped from the candidates.

### Aliases may drop words, never add or swap them

A DB alias is used only if every word of its target already appears in the alias
("medium acorn squash" → "acorn squash" is fine, "maple syrup" → "apple syrup" is not).
The oils-to-olive-oil entries are removed from the static map.

### Backward compatibility

API response shapes are unchanged. If `usda_foods` is missing or empty (production before
the import has run), the engine uses the old matcher. `INGREDIENT_MATCHER=legacy` forces
the old matcher, and `pnpm eval --legacy-matching` measures it.

**Update (2026-12-23):** the foods now ship with the API as `src/data/usda-foods.json`, so the
table is no longer needed at runtime. Production had run on the old matcher for ten days because
nobody had imported the table there. USDA data is public, small (1.3 MB) and changes about once a
year, so shipping it with the code removes that manual step.

## Consequences

- Nutrition shown for an ingredient is now one real USDA food, which can be named
  (fdcId + description), instead of an average over unrelated foods.
- The reviewed table makes the 62 eval ingredients 100% correct, but only because the
  same person wrote both. The honest number for names outside the table is the
  lexical-only matcher's (`usda-lexical` in `docs/EVAL.md`).
- The lexical matcher still misses some cases: "all-purpose flour" picks "Flour, 00",
  "bacon" picks turkey bacon, "hot dog" picks a hot-dog roll. These are why the reviewed
  table exists, and why an embedding fallback may help.
- Production needs `pnpm --filter @workspace/scripts usda-foods` run once against its
  database. Until then it keeps the old behaviour.

## Not done yet: embedding fallback

The plan adds pgvector nearest-neighbour matching as step 3, before "no match", for names
that neither the table nor the lexical rules catch. It needs a local embedding model
download and the pgvector extension on the database, so it is waiting for approval. It
will be kept only if `pnpm eval:match` improves for `usda-lexical` without new wrong
matches.
