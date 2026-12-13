# ADR 0002: Where grams come from, in what order, and how unsure we are

- Status: accepted (Phase 3a, 2026-12-13)
- Code: `artifacts/api-server/src/services/quantities/to-grams.ts`, `portions.ts`, `tables.ts`

## Context

The optimizer needs real totals per serving. Our nutrition data is per 100 g, so every
recipe line ("1½ cups milk", "2 cloves garlic", "1 large onion") must become grams.
A wrong conversion silently corrupts every number after it. So the rule is: **never guess
silently**. Each result carries its source and a confidence level.

## Decision

### Sources, tried in this order

1. **Mass units** (g, kg, mg, oz, lb) and **package weights on the line** ("1 (14 oz)
   can"). These are exact definitions (1 lb = 453.59237 g).
2. **USDA household measures** from FoodData Central SR Legacy `food_portion.csv`
   ("Sugars, brown: 1 cup packed = 220 g"). `scripts/importers/usda-portions.ts`
   extracts them into `src/data/usda-portions.json`: 6,460 measures for 4,287 foods in
   762 groups.
   - **Which food:** foods are grouped under the same names as our nutrition table, so
     grams and nutrition describe the same food. Inside the group, the best match is
     the food with (a) the most of the line's words, then (b) the fewest extra words.
     Words like "raw", "whole" and "fluid" don't count as extra; processed or stand-in
     words ("dried", "canned", "imitation") count 3x. Then (c) the most USDA measures,
     then (d) the lowest fdcId.
   - **Which measure:** first one whose USDA wording matches the line's preparation
     ("cup, chopped" for "chopped onion"), then a plain one, then USDA's first listed
     one. The last case is marked *assumed*.
3. **Exact volume maths on the same USDA food.** If USDA has only "1 cup = 244 g",
   1 tbsp is 244 / 16. US customary volumes are used throughout, because USDA's
   measures are US cups.
4. **Reviewed tables:** `src/data/density-table.json` (grams per cup) and
   `src/data/piece-weights.json` (grams per piece or size). Each entry must cite a
   source; Zod checks this when the server starts. An entry stays an *estimate* until
   its `needs_review` is set to false. The density table starts empty on purpose:
   entries are added when real recipes hit gaps (3b), never invented. The piece table
   has one entry: a plain "egg" is a large egg, USDA's 50 g.
5. **USDA by size, size assumed:** "1 onion" uses USDA's *medium* (110 g), marked
   *assumed*, and the note lists the other sizes.
6. **pinch / dash:** no standard exists. They are counted as 1/16 and 1/8 tsp and
   marked *estimate*.
7. Otherwise **unknown**: grams is `null`, and the note says why. Examples: "salt to
   taste", "a handful", "katori", or no data for the food.

### Confidence levels

| Level | Meaning |
|---|---|
| `exact` | Mass units or a package weight. |
| `data` | A USDA measure, exact volume maths from one, or a reviewed table entry. |
| `assumed` | Real data, but the line left something open: no size, a range (we use the middle), an ambiguous USDA measure, or a suspicious database group. The note says what was assumed. |
| `estimate` | pinch/dash, or a table entry nobody has reviewed yet. |
| `unknown` | No number. |

### Suspicious database groups

Our ingredient resolver sometimes picks the wrong row. "honey" becomes "honey roll
sausage", "cola" becomes "baking chocolate", "eggs" becomes "egg custard". That would
make *both* grams and nutrition wrong. When the group's name has words the line doesn't
use, and a USDA food named like the line matches better, the converter weighs that food
instead. It sets `groupMismatch: true` and caps confidence at *assumed*. The optimizer
(3c) must not trust the nutrition of such a line until the resolver is fixed. A group
made only of the line's own words ("rice" for "rice", "sugar" for "brown sugar") is
always trusted.

## Alternatives considered

- **One average density per ingredient group.** Rejected. Groups mix forms: "milk"
  includes dry milk at 128 g/cup and fluid milk at 244 g/cup.
- **Ask the LLM for grams.** Rejected by ADR 0001.
- **Assume a metric cup (250 ml).** Rejected for now, because USDA's measures are
  US cups (236.6 ml). Indian recipes often use 250 ml cups, about 5.7% more; when a
  line says so, it can be given in ml.

## Consequences and known limits

- Coverage probe (2026-12-13, dev DB, "1 cup <ingredient>" for the 62 eval gold
  ingredients): 38 `data`, 19 `assumed` (9 of them suspicious groups), 5 `unknown`
  (ketchup, garlic salt, ground beef, french fries, pepperoni). This is a probe of the
  converter, not a benchmark of the app.
- SR Legacy is from 2018 and US-centric. Indian staples (paneer, garam masala, atta)
  mostly have no measures yet. That is Phase 3b.
- The matching is heuristic. It can still pick a near-miss food, e.g. "white bread"
  → "wheat flour, white, bread" when the resolver hands it the flour group. The
  `source` string always names the USDA food used, so a reviewer can see it.
