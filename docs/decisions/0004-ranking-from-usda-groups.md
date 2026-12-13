# 0004 — Substitutes come from USDA foods, behind a hard "healthier" gate

Date: 2026-12-13 · Status: accepted (step 3a.6) · Branch: `phase-3a6-ranking`

## Context

3a.5 matched each ingredient to the right USDA food, but candidates still came from the old
pipeline: the `ingredients` table, roles guessed by regex over names (`inferRole`), and many
hand-tuned score tweaks. In the app test this gave swaps like bouillon cube → jellyfish and
olive oil → fish oil. Only 42% of top-3 items were both healthier and sensible.

## Decision

When the USDA matcher resolves the original food, the ranker (`services/ranking/`) works only
with generic USDA foods:

1. **Families from USDA's own food categories.** Every USDA food has a category ("Dairy and Egg
   Products", "Fats and Oils", …). Each maps to a kitchen family. The first word of the USDA
   description refines mixed categories: eggs, butter, oils, sweeteners, jams, flours. A few
   bridges allow the swaps cooks actually make across families (butter ↔ yogurt, ground beef →
   lentils, salt → lemon juice). These are about 20 rules over USDA's own groups, replacing the
   keyword lists over free-text names. (`families.ts`)
2. **Candidates from three sources:**
   - **variants**: foods named like the original ("Milk, nonfat" for "Milk, whole");
   - **neighbors**: the plainest food of each kind in a compatible family whose energy shape
     (protein / starch / sugar / fat share of calories) is close, cosine ≥ 0.85;
   - **direct**: rows from the substitution dataset, matched to USDA foods and kept only when
     the family is compatible. (`candidates.ts`)
3. **Hard filters before scoring:**
   - The food is generic and has core nutrition.
   - It is not rare (game meat, turtle) and not a processing ingredient (baking soda, crude bran).
   - It is not a waterier form of the original (cooked pasta for dry pasta, syrup for sugar).
   - It is **healthier by the FDA "reduced" rule**: at least one of calories, sugar, sodium or fat
     is ≥ 25% lower, and none is meaningfully higher (`healthier.ts`).
   - When the original is mostly fat or mostly sugar, the swap must cut that nutrient.
4. **Scoring is unchanged** (`scoreSubstitute`), plus a hand-set `sameFoodBonus` (0.08) for
   variants, so "lowfat milk" ranks above "almond milk" for "whole milk".
5. **No candidate passes → say so.** We return the existing "Any … alternative" placeholder
   with an honest reason, never a swap that fails the gate. No LLM call.

The old ranker stays behind `SUBSTITUTE_RANKER=legacy` and `pnpm eval --legacy-ranking`. It is
also the fallback whenever the USDA matcher does not resolve the food.

## Why

- **USDA groups are curated data**; regexes over names are guesses. "Butterbur" is a
  vegetable, not butter, because USDA files it under vegetables.
- **The gate makes "healthier" a rule, not a hope.** Previously, 39% of top-3 items were not
  healthier at all.
- **"No good swap" is a valid answer.** Showing "olive oil → light butter" is worse than
  showing nothing.

## Trade-offs and limits

- The gate measures the same thing as the eval's "nutrition wins" metric, so that metric is
  nearly 100% by construction. **Hit@3 and the bad-swap rate are the independent checks**,
  since they come from labels made without looking at USDA data.
- Per-100 g comparison: healthier per 100 g is not always healthier per serving (stevia vs
  sugar is not used gram for gram). The 3a quantities step handles portions.
- Fats remain weak (Hit@3 18%): most labelled fat swaps (applesauce for oil, yogurt for
  mayonnaise) cross families in a way only baking context justifies. We accept this rather than
  bridge oil → fruit for every recipe.
- Families are about 20 hand-written rules. They are small and tested (`ranking.test.ts`), but
  still rules.
- The first request after start builds a "plainest food per kind" index (~2 s). Server start
  warms it (`warmSubstitutionCaches`).
