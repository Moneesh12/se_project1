# 0005 — Judge "healthier" on saturated fat and fiber, not total fat

Date: 2026-12-13 · Status: accepted (step 3a.7) · Branch `phase-3a7-error-analysis`

## Context

The error analysis (`docs/ERROR_ANALYSIS.md`) found that 14 of the 35 failing eval items share
one cause: the healthier check (ADR 0004) compared calories, sugar, sodium and **total** fat.
- Every oil is 100% fat, so olive oil for lard was "no better".
- Brown rice has 2.5 g more total fat than white rice, so it was "worse".
- Whole-grain flour and pasta looked "the same", because their advantage is fiber, which we
  never imported.

## Decision

1. Import **saturated fat** (USDA nutrient 1258) and **total dietary fiber** (1079) into
   `usda_foods`. They are USDA values, never ours. The import adds the columns in place
   (`ADD COLUMN IF NOT EXISTS`).
2. The nutrients to limit are **calories, sugar, sodium and saturated fat**. Total fat is used
   only when either food has no saturated-fat value.
3. **More fiber counts as an improvement**, less fiber as "worse". The bar is the same 25% plus
   2% of the Daily Value (0.56 g) as the other nutrients.
4. A rise is **not "worse" while the substitute stays at FDA's "low" level** for that nutrient:
   low calorie ≤ 40 kcal, low sodium ≤ 140 mg, low saturated fat ≤ 1 g, sugar-free < 0.5 g.
5. When the original is mostly fat, cutting **saturated** fat satisfies "must cut fat" (ADR 0004).

## Why

- **FDA's updated "healthy" claim** limits saturated fat, sodium and added sugars and has no
  total-fat limit, and the Dietary Guidelines ask for more whole grains and fiber. Swapping
  saturated for unsaturated fat is standard public-health advice. The old rule contradicted it.
- **Each threshold is a published one** (25% "reduced", 2% DV "meaningful", FDA "low" levels),
  so the rule can be explained without hand-tuning.

## Trade-offs

- FDA defines "low" and "reduced" **per serving**; we apply the amounts **per 100 g**, which is
  stricter for small servings and looser for large ones, until recipe quantities are used.
- The eval's "nutrition wins" metric keeps its original four-nutrient, total-fat rule on
  purpose, as a fixed yardstick. It therefore does not count saturated-fat or fiber wins, and it
  fell from 98.7% to 75.4%. That drop is the rule change, not worse swaps: every lost win is
  explained in `docs/EVAL.md`. Hit@3 and the bad-swap rate are the independent checks.
- Production must re-run `pnpm --filter @workspace/scripts usda-foods` before deploying this,
  to add the two columns. Until then the matcher can't load the table and the API falls back to
  the legacy path; it degrades, it doesn't crash.
