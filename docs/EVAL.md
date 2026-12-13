# Ranking evaluation

How we measure whether VitalSub's substitutes are any good, and how fast the pipeline is.

VitalSub's promise is that every suggestion is **proven by USDA numbers**, not guessed. So quality is
measured two ways: **nutrition accuracy**, computed from USDA numbers against a public FDA standard
(no answer key needed), and **recipe fit**, checked against a small human-reviewed answer key. The app
never reads the answer key; it only marks the engine's work.
Every change to ranking adds a row to the tables below. No improvement is claimed without a number here.

## How to run

```bash
pnpm eval                       # baseline, one ingredient at a time (slow from far away; see Latency)
pnpm eval --concurrency 8       # same quality numbers, 8 ingredients at a time, no latency
pnpm eval --timing              # 12-item timing set, one at a time: latency + DB queries
pnpm eval --no-flavor           # ablations (combine with --concurrency 8)
pnpm eval --no-feedback
pnpm eval --nutrition-only
pnpm eval --legacy-matching     # the old ingredient matcher (before 3a.5)
pnpm eval:match                 # ingredient-matching accuracy (see "Ingredient matching" below)
```

Needs `DATABASE_URL` in the repo-root `.env`, pointing at a **dev** database (we use the Neon `dev` branch).
Results are saved to `eval/results/<timestamp>-<label>.json`, with every item's top results.

**Safety:** the eval forces its DB session to read-only (and refuses to run otherwise), prints which
Neon branch it is connected to, and never calls the paid LLM fallback.

## The labelled set (`eval/gold.jsonl`)

62 common ingredients covering every role: sweetener 10, dairy 11, fat 11, thickener/starch 11,
seasoning 7, other 12. Each line has:

- `acceptable`: substitutes a cook would accept as a healthier swap that still works in the recipe
- `unacceptable`: substitutes that are wrong or not healthier (e.g. lard for butter)
- `role`, `notes`, and `needs_review: true`

The labels were drafted from general cooking and nutrition knowledge **without looking at the database
or the engine's output**, so the eval doesn't grade the seed data (`substitutionsTable`) against itself.
Two exceptions are marked in `notes`: absurd results seen in a live test (e.g. "turtle" for eggs) were
added to `unacceptable`. **All labels still need a human review** (`needs_review: true`).

## Metrics

A substitute **matches** a label when every word of the label appears in its name, ignoring case and
plurals: "almond milk" matches "almond milk, unsweetened", but "turkey bacon" does not match "turkey".
A substitute is **relevant** if it matches `acceptable` and not `unacceptable` (unacceptable wins).

| Metric | Meaning |
|---|---|
| **Hit@3** | Share of ingredients with at least one relevant substitute in the top 3. |
| **MRR** | Mean of 1 / (rank of the first relevant substitute); 0 if none. |
| **nDCG@5** | Ranking quality of the top 5 with binary relevance; the ideal puts min(5, number of acceptable labels) relevant items first. |
| **Bad-swap rate** | Share of all top-3 items that are bad: in `unacceptable`, or a different role from the ingredient (fat ↔ dairy allowed; not checked for role "other"), or more sugar than the original for a sweetener. A labelled-acceptable item is never bad. The role check uses the eval's own keyword roles (`eval/metrics.ts`), not the engine's, so the engine isn't graded by its own logic. |
| **Nutrition wins** | Share of top-3 items that are measurably healthier by USDA numbers (per 100 g): at least one of calories, sugar, sodium or fat is at least **25% lower** (the FDA rule for "reduced"/"less" claims) and none of them is meaningfully higher. "Meaningful" means a change of at least 2% of the FDA Daily Value (40 kcal, 1 g sugar, 46 mg sodium, 1.56 g fat), so tiny numbers don't count. Missing nutrition counts as not a win. |
| **Healthy + sensible** | **Headline metric.** Share of top-3 items that are a nutrition win **and** not a bad swap. Being lower in calories doesn't make moose a substitute for cola. |
| **Coverage** | Share of ingredients with at least one real ranked result (the "Any X alternative" placeholder doesn't count). |
| **LLM-fallback rate** | Share of ingredients where no candidate survived ranking, so production would call the LLM. The eval does not call it. |
| **Resolved in DB** | Share of ingredients found in the ingredients table at all. |
| **Latency p50/p95** | Wall-clock time per ingredient, one at a time, on the fixed timing set. |
| **DB queries p50/p95** | Database round trips per ingredient, on the fixed timing set. Unlike latency, this doesn't depend on how far the machine running the eval is from the database. |

### Ablations

Each ablation sets one signal's weight to 0 **without re-scaling the others**, so a row answers
"what does the score lose without this term?". Filters, role adjustments and the dataset confidence
multiplier always stay on.

- `--no-flavor`: FlavorDB similarity and its +3 bonus removed.
- `--no-feedback`: user-feedback rating removed (and its DB lookups skipped).
- `--nutrition-only`: only health improvement (35%) and nutrition similarity (35%); flavor, feedback and all bonuses removed.

## Results

### Baseline (2026-12-13, commit before Phase 2, Neon `dev` branch)

Quality, all 62 items (`--concurrency 8`):

| Run | Healthy + sensible | Nutrition wins | Hit@3 | MRR | nDCG@5 | Bad-swap rate |
|---|---|---|---|---|---|---|
| **Baseline** | **35.4%** | **51.0%** | **22.6%** | **0.188** | **0.089** | **37.4%** |
| no-flavor | 36.1% | 52.4% | 21.0% | 0.168 | 0.083 | 38.8% |
| no-feedback | 34.7% | 50.3% | 21.0% | 0.183 | 0.084 | 37.4% |
| nutrition-only | 38.1% | 52.4% | 19.4% | 0.151 | 0.075 | 36.7% |

All four runs: coverage 87.1%, LLM-fallback 12.9%, resolved in DB 67.7%. In the baseline, 32 of the 147
top-3 items have missing nutrition, all because the original ingredient wasn't found in the DB.
("Healthy + sensible" was added after these runs and computed from their saved results with the same
formula the runner now uses.)

Baseline Hit@3 by role: sweetener 40.0%, dairy 45.5%, fat 18.2%, thickener 0.0%, seasoning 14.3%, other 16.7%.
Bad swaps in the baseline top 3: 33 unacceptable, 22 role changes.

Speed, 12-item timing set (`--timing`, one at a time, from a laptop ~223 ms round trip from Neon us-east-1):

| Run | Latency p50 | Latency p95 | DB queries p50 | DB queries p95 | DB queries total |
|---|---|---|---|---|---|
| **Baseline** | 37.1 s | 139.7 s | 152 | 620 | 2,478 |
| Phase 2 (no N+1 queries), run 1 | 1.6 s | 3.8 s | 3 | 3 | 36 |
| Phase 2, run 2 (final code) | 1.1 s | 1.7 s | 3 | 3 | 36 |

Latency here is roughly *queries × network round trip*, so it depends on where the eval runs.
The query count does not, which is why Phase 2 is judged on it first. The two Phase 2 runs differ only
by network noise (run 1's p95 is one slow "whole milk" call); both are shown rather than picking the better one.

### Phase 2 — speed (2026-12-13)

The engine used to run one SQL query per candidate (up to ~400 per ingredient): one to look up
the candidate's nutrition and one for its feedback rating. Now:

- the ingredients + nutrition table (983 rows) is loaded **once** and candidates are matched in memory,
  with exactly the old SQL rules (same match test, same first-250 cut-off, same row order for ties);
- feedback averages come from **one** `GROUP BY` query per ingredient.

**Ranking is unchanged**: `pnpm eval:compare` shows 0 of 62 ingredients with any change in the ranked
names or scores, and every metric above is identical. DB queries per ingredient went from
**152 / 620 (p50 / p95) to 3 / 3**; latency from **37.1 s / 139.7 s to 1.1–1.6 s / 1.7–3.8 s**.

### Phase 3a.5 — ingredient matching (2026-12-13)

Each ingredient now becomes **one generic USDA food** instead of a substring match over averaged name
groups. The order is: a reviewed table, then the plainest food named after the ingredient, then no
match. Brands, restaurant foods and meals are excluded, and wrong aliases are filtered out. See
`docs/decisions/0003-ingredient-matching.md`.

#### Ingredient matching (`pnpm eval:match`, 62 eval ingredients)

The labels in `eval/match-gold.jsonl` are hand-written patterns over USDA descriptions, for example
`^Honey$` or `^Milk, whole, 3\.25% milkfat`, all `needs_review: true`.

| Matcher | Right food | Right group | Calories within 15% | Matched anything |
|---|---|---|---|---|
| Old (substring over name groups) | n/a | **41.9%** | 38.7% | 69.4% |
| New, lexical rules only (no reviewed table) | 75.8% | 82.3% | 77.4% | 90.3% |
| **New, with reviewed table** (production) | **100%** | **100%** | **88.7%** | 98.4% |

- *Right group*: the matched name group contains an acceptable food. This is the only fair test for
  the old matcher, which matches groups, not foods.
- *Calories within 15%*: compared with the median of the acceptable foods. It is below 100% even when
  every food is right, because the median of a range differs from the plain food we pick. For example,
  ground beef runs from 70% to 97% lean, and we pick 80/20.
- **Caveat:** the reviewed table and the labels were written by the same person, so 100% is close to
  true by construction. The **lexical-only row (75.8%)** is the honest estimate for names outside the
  table. The one "Matched anything" miss is garlic salt, which has no USDA food; not matching it is
  correct.

#### Ranking (`pnpm eval --concurrency 8`)

| Run | Healthy + sensible | Nutrition wins | Hit@3 | MRR | nDCG@5 | Bad-swap rate | Coverage | LLM-fallback |
|---|---|---|---|---|---|---|---|---|
| Before 3a.5 (= baseline) | 35.4% | 51.0% | 22.6% | 0.188 | 0.089 | 37.4% | 87.1% | 12.9% |
| Old matcher + alias fixes only | 34.7% | 49.7% | 29.0% | 0.238 | 0.106 | 36.7% | 87.1% | 12.9% |
| **After 3a.5** (new matcher) | **40.0%** | **58.2%** | **22.6%** | **0.206** | **0.087** | **32.4%** | **100%** | **0%** |
| After, but candidates keep group-average nutrition (ablation) | 41.5% | 59.6% | 22.6% | 0.210 | 0.091 | 31.6% | 100% | 0% |

What this shows:

- **Better:** healthy + sensible went from 35.4% to 40.0% and nutrition wins from 51.0% to 58.2%. The
  bad-swap rate fell from 37.4% to 32.4%. Every eval ingredient now gets ranked results: coverage is
  100%, and the LLM fallback is never needed. Only 5 top-3 items still lack nutrition, down from 32.
- **Hit@3 did not improve.** It is 22.6%, the same as the baseline, and lower than the 29.0% from fixing
  the aliases alone. The ablation row shows the cause is not the candidates' nutrition. It is the
  *original* ingredient now being the right food. Per item, 4 gained a hit (corn syrup, whipped cream,
  white rice, eggs) and 8 lost one (ice cream, mayonnaise, lard, all-purpose flour, breadcrumbs,
  ketchup, ground beef, bacon). Some old hits were luck. Ground beef "hit" via buffalo, and ketchup via
  a list that also had water and turtle. Others are real losses from the old role and category rules.
  For example, mayonnaise now sits in the condiment group, so it gets fish broth and lemon juice.
- **Bad swaps by type:** role changes rose from 22 to 36 and unacceptable picks fell from 33 to 19.
  Items that used to match nothing (bouillon cube, teriyaki, barbecue sauce) are now ranked, and the
  old candidate rules give them nonsense (bouillon cube → jellyfish). This is the "roles from food
  groups" and "candidates by food group" work planned next, not a matching problem.
- Hit@3 by role after 3a.5: sweetener 60.0%, dairy 45.5%, fat 0.0%, thickener 18.2%, seasoning 0.0%,
  other 8.3%.

### Phase 3a.6 — ranking from USDA food groups (2026-12-13)

New ranker in `services/ranking/` (ADR 0004). Candidates are generic USDA foods from compatible
food families, and they must pass a hard healthier gate (FDA 25% rule) before scoring. The old ranker is kept as
`--legacy-ranking`. Both rows use the same code otherwise, including 3a.5 matching and the nine
reviewed entries moved to complete SR Legacy foods (mayonnaise, oils, breads, tortillas, spaghetti).

#### Ranking (`pnpm eval --concurrency 8`)

| Run | Healthy + sensible | Nutrition wins | Hit@3 | MRR | nDCG@5 | Bad-swap rate | Coverage | LLM-fallback |
|---|---|---|---|---|---|---|---|---|
| Before 3a.6 (`--legacy-ranking`) | 42.4% | 61.2% | 24.2% | 0.210 | 0.088 | 31.8% (35 role, 19 unacc.) | 100% | 0% |
| **After 3a.6** (USDA ranker) | **77.6%** | **96.2%** | **45.2%** | **0.384** | **0.214** | **19.2%** (17 role, 13 unacc.) | **100%** | **0%** |

Hit@3 by role:

| Role | Before | After |
|---|---|---|
| sweetener (10) | 60.0% | 70.0% |
| dairy (11) | 45.5% | 81.8% |
| fat (11) | 9.1% | 18.2% |
| thickener (11) | 18.2% | 27.3% |
| seasoning (7) | 0.0% | 28.6% |
| other (12) | 8.3% | 41.7% |

Latency (`--timing`, 12 items, sequential, caches warmed first as the server does at startup;
two runs each): before p50 1121–1171 ms, p95 1410–1548 ms; after p50 1075 ms, p95 1372–1562 ms.
**No measurable change**: the run-to-run noise from Neon is larger than the difference. Both use
3–4 DB queries per ingredient.

Match eval after moving the nine reviewed entries: calories within 15% went from 88.7% to
**93.5%**; right food and right group stay at 100%.

What this shows:

- **Read "nutrition wins" with care.** The new gate only lets through foods that pass the same
  FDA rule the metric checks, so 96% is close to true by construction. The two items that fail
  have missing nutrition. **Hit@3 and the bad-swap rate are the independent checks**, because the
  labels were written without USDA data. Both improved: Hit@3 rose 21 points (13 items) and
  bad swaps fell from 54 to 30.
- **What got better:**
  - Dairy: whole milk → soy, oat or 1% milk; heavy cream → half and half; ice cream → light ice
    cream.
  - Sweeteners: honey, maple syrup and molasses → stevia.
  - Meats: ground beef → 95% lean; bacon → Canadian bacon.
  - Eggs → egg white. Soy sauce and teriyaki sauce → low-sodium soy sauce.
- **Tried and dropped along the way** (result files `3a6-try1` to `try4`):
  - The first version capped neighbors at one food per USDA group and required the same cooking
    state. Sweeteners fell to 0%, because stevia sits in a group with sugary blends, and starches
    got nothing.
  - A sweet ↔ produce bridge gave honey → fruit butter.
  - Sugar → syrup "wins" were only water.
  - The final rules group foods by kind and only block *waterier* forms.
- **Still weak:**
  - **Fats are 18%.** Olive oil, lard and bacon grease only get light butter, which is labelled
    unacceptable for oils. The labelled swaps (applesauce for oil, avocado for mayonnaise)
    cross families, and we chose not to bridge oil → fruit for every recipe (ADR 0004).
  - **Starches:** white rice, couscous and egg noodles mostly get whole grains like "sprouted
    wheat", counted as role changes. Cauliflower rice and zucchini noodles are vegetables, which
    the starch family does not bridge.
  - **Seasonings:** salt → capers or broth.
  - **Chocolate chips and cola** get cross-role picks such as cocoa powder and Propel.
- Small sample: 62 items, so one item is 1.6 points. Labels are drafts awaiting review.

### Phase 3a.7 — error analysis: saturated fat, fiber and unknown values (2026-12-13)

Found by reading every failing item (`docs/ERROR_ANALYSIS.md`): 14 of 35 failures came from a
healthier check that could not see saturated fat or fiber. Fix described in ADR 0005.

**The eval metric was fixed first.** `eval/metrics.ts` read a missing nutrient as 0, so "heavy
cream sugar: not measured" → "4 g" counted as *worse*. It now skips unknown values, as the app
does. To keep the comparison fair, the "before" row was **re-run on the old code with the fixed
metric**. Only "nutrition wins" and "healthy + sensible" changed; Hit@3, MRR, nDCG and bad
swaps are identical to the 3a.6 row.

| Run | Healthy + sensible | Nutrition wins | Hit@3 | MRR | nDCG@5 | Bad-swap rate | Coverage |
|---|---|---|---|---|---|---|---|
| Before 3a.7 (3a.6 code, fixed metric) | 80.1% | 98.7% | 45.2% | 0.384 | 0.214 | 19.2% (17 role, 13 unacc.) | 100% |
| + saturated fat and fiber in the gate | 64.3% | 75.4% | 53.2% | 0.429 | 0.236 | 15.2% | 100% |
| + same-group bonus (first try: all groups) | 63.7% | 74.9% | **45.2%** | 0.425 | 0.226 | 14.0% | 100% |
| + same-group bonus, not for meat or shelf groups | 64.9% | 75.4% | 54.8% | 0.468 | 0.252 | 14.0% | 100% |
| **After 3a.7** (+ no lecithin, industrial fats, supplement mixes) | **64.9%** | **75.4%** | **56.5%** | **0.485** | **0.257** | **14.0%** (15 role, 9 unacc.) | **100%** |

Hit@3 by role:

| Role | Before | After |
|---|---|---|
| sweetener (10) | 70.0% | 70.0% |
| dairy (11) | 81.8% | 81.8% |
| fat (11) | 18.2% | **54.5%** |
| thickener (11) | 27.3% | **54.5%** |
| seasoning (7) | 28.6% | 28.6% |
| other (12) | 41.7% | 41.7% |

Latency (`--timing`, 12 items, sequential, warm, two runs): before p50 730 ms / p95 1203 ms
(one run, 3a.7 code before the last filter); after **p50 713–746 ms / p95 770–849 ms**.

What this shows:

- **Hit@3 rose by 7 items (28 → 35),** all in oils, fats and grains:
  - olive oil, coconut oil, lard, bacon grease → canola, avocado or olive oil;
  - all-purpose flour → whole-grain flour; white rice → brown rice; pasta → whole-wheat pasta.

  Bad swaps fell from 30 to 24, and no item lost a hit.
- **The third row is a regression the eval caught.** Giving every same-group food a bonus moved
  beef stew meat above lean ground beef and other sauces above low-sodium soy sauce. USDA groups
  meats by animal and sauces under "Sauce", so for those the group is not one kind of food.
  Limiting the bonus fixed it.
- **"Nutrition wins" fell from 98.7% to 75.4%, and that is expected.** This metric keeps the
  old four-nutrient, total-fat rule as a fixed yardstick, so it cannot see the new reasons a swap
  is healthier. Every one of the 40 top-3 items it no longer counts was checked:
  - **29** are healthier on saturated fat or fiber only (canola oil for olive oil, whole-grain
    flour);
  - **6** have a small sodium rise but stay FDA "low sodium" (light sour cream);
  - **5** trade a small total-fat rise for more fiber (brown rice).

  None is a sugar or calorie increase.
- **Explanations no longer claim what we don't know.** Unknown sugar was shown as "Zero sugar"
  and "100% less sugar (0.0g vs 4.1g)". Trivial changes no longer become the headline reason
  ("lower sodium" for 5 → 4 mg). Swaps decided by saturated fat or fiber now say so with the
  USDA numbers. Recipe totals add a nutrient only when both sides know it, and name the
  ingredients left out.

### What the baseline tells us

- **The ingredient lookup is the biggest problem.** A third of the items (32%) don't resolve to any DB row, and many that do resolve to the wrong one: honey → "honey roll sausage", eggs → "egg custard", white bread → "subway", crackers → "cracker barrel", hot dog → "pickle relish". Everything after that ranks substitutes for the wrong food, which explains results like turtle, moose and owl.
- **"Healthier on paper" isn't enough.** About half the top-3 suggestions are nutrition wins, but almost a third of those (23 of 75) are culinary nonsense: molasses → mouse nut, jam → melon, cola → moose. That's why the headline metric needs both checks.
- **The scoring signals barely matter yet.** Removing flavor or feedback costs about 1.6 points of Hit@3; keeping only nutrition costs 3.2. With the wrong candidates going in, weighting them differently can't help much.
- **Thickeners and fats are the weakest roles** (0% and 18% Hit@3), and the oil alias bug shows up directly (vegetable oil and olive oil both rank fish oil and lard).
- **The query count is the speed problem**: up to 620 sequential queries for one ingredient (eggs).
- Small sample caveat: 62 items, so one item is 1.6 points. Labels are drafts awaiting review.
