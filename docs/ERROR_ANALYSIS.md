# Error analysis: where the recommender fails, and why

Date: 2026-12-13 · Step 3a.7 · Branch `phase-3a7-error-analysis`

Metrics say *how often* the recommender is wrong. This document is about *how* it is wrong:
I read the top results for all 62 eval ingredients, sorted every failure by its root cause,
fixed the biggest cause, and measured the change.

## Method

- Starting point: `main` after 3a.6, file `eval/results/*-3a7-before-fixedmetric.json`
  (Hit@3 45.2%, bad-swap rate 19.2%).
- An item counts as a failure when no acceptable substitute is in its top 3, or when a
  top-3 item is labelled unacceptable or changes the food's role.
- **35 of 62 items failed.** For each one I read the top 6 suggestions next to its labels and
  wrote down the **primary** cause. Where an item had two problems, I picked the one that
  explains the top result. The classification is my judgement; the per-item lists are in the
  result files.

## Failure types (before the fix)

| # | Root cause | Items | Examples |
|---|---|---|---|
| A | **The healthier check can't see saturated fat or fiber.** It compared calories, sugar, sodium and *total* fat only. | **14** | Olive oil vs lard: both 100% fat, so "no better". Brown rice vs white rice: 2 g more total fat, so "worse". All 7 oils and fats and all 7 grains and breads got only weak swaps (light butter, raw wheat berries) |
| B | **Numerically similar, but not what a cook would use.** The neighbor has a similar nutrient shape but a different use | 12 | Deli ham → veal; hot dog → beef chuck; French fries → bok choy; peanut butter → acorns; salt → broth; ketchup → tomato soup |
| C | **USDA has no row for the swap cooks use** | 6 | Garlic powder (garlic salt has no USDA row at all), whipped topping, evaporated *skim* milk, diet jam, sparkling water for cola |
| D | **Healthier per 100 g, not per use** | 3 | Sugar → molasses (less sugar per 100 g, still a sugar), ranch → mayonnaise dressing |

There were also smaller problems that showed up on the way, not counted as item failures:
- **Unknown values shown as 0.** Heavy cream's USDA row has no sugar value. The explanation
  said "100% less sugar (0.0g vs 4.1g)" and the comparison said "Zero sugar". The eval's own
  nutrition metric made the same mistake (`?? 0`).
- **Weak reasons.** "Recommended because it provides lower sodium" for 5 mg → 4 mg, and
  "100% more protein" for 0 g → 0.9 g: true, but not a reason anyone would pick a food for.
- **Two data sources in one comparison.** In the recipe view, the original's nutrition came from
  the old catalog while the substitutes came from USDA.

## What I fixed

**Type A (the biggest).** Data and rule, both from public standards:
1. Imported **saturated fat** (USDA nutrient 1258) and **fiber** (1079) for all 8,262 foods.
   They are present for 92% of the generic foods.
2. The healthier check uses **saturated fat instead of total fat**. That follows FDA's updated
   "healthy" claim, which limits saturated fat, sodium and added sugar but not total fat.
3. **Fiber counts**: at least 25% and 0.56 g (2% of the Daily Value) more is an improvement,
   the same amount less is "worse".
4. A rise is not "worse" while the swap still meets FDA's **"low"** level for that nutrient:
   brown rice's +0.4 g saturated fat still leaves it a low-saturated-fat food.
5. Foods in the original's own USDA group (brown rice for white rice) get the same small bonus
   as lighter versions of the same food, except where the group is a shelf heading ("Sauce, …")
   or an animal ("Beef, …"). The first version without that exception moved beef stew meat
   above lean ground beef; the eval caught it, and the exception fixed it.

**Smaller fixes:** unknown is said as unknown, everywhere (API, explanation, comparison, recipe
totals, the eval metric). Reasons only cite changes of at least 2% of the Daily Value, and they
lead with the fact that decided the swap ("Brown rice has 2.1g more fiber than rice (3.4g vs
1.3g per 100g)"). Lecithin, industrial fats and supplement mixes are no longer suggested.

## Result

| | Before | After |
|---|---|---|
| Type A items with a hit | 0 of 14 | **7 of 14** |
| Bad top-3 items in type A | 12 | **8** |
| All items with a hit | 28 of 62 | **35 of 62** |
| Hit@3 | 45.2% | **56.5%** |
| Bad-swap rate | 19.2% | **14.0%** |

Full numbers are in [`EVAL.md`](EVAL.md). Newly fixed: olive oil, coconut oil, lard, bacon
grease, all-purpose flour, white rice, pasta.

## Not fixed yet, and what would fix it

- **B (12 items)** needs a sense of *how a food is used*, not only what it contains. Cured vs
  fresh meat, side dish vs vegetable, spread vs nut. Options: tag processing level from the USDA
  description; or let an LLM propose swaps and have the USDA data verify them, the next planned
  step.
- **C (6 items)** needs foods outside USDA's generic list. Garlic powder exists, but "garlic
  salt" has no row to match. Branded data (OpenFoodFacts) or an LLM proposal could fill these.
- **D (3 items)** needs per-serving comparison, which the recipe-quantities work enables.
- In type A, **margarine, vegetable oil, ghee, white bread, breadcrumbs, egg noodles and couscous
  still miss.** Mostly the right food is there but ranked 4th–6th, or the original's USDA match
  is itself a blend (vegetable oil → "vegetable oil spread").
