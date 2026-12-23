# VitalSub improvement checklist

Tracks the phased improvement plan. Each phase is one branch / PR. A phase is only
ticked off after typecheck (and, from Phase 6 on, tests) pass and the owner has approved it.

Legend: `[x]` done · `[ ]` to do · `[~]` waiting on a decision from the owner

---

## Phase 0 — Hygiene and a real README  (branch `phase-0-hygiene`)

- [x] Pre-check: local folder matches `origin/main` (same commit `c5d85c6`, clean tree, no `.env` files tracked)
- [x] Remove `lib/db/check-subs.mjs` and `lib/db/check-tables.mjs` (they held a hard-coded Railway URL; that DB has been deleted, so the leaked credential is dead — approved by owner)
- [x] Add `.env.example` files (names only): repo root, `artifacts/api-server`, `artifacts/recipe-sub`
- [x] Make `predev` cross-platform (`scripts/ensure-port-free.mjs`: checks `.env` exists and the port is free; tested free + busy + missing-`.env` cases)
- [x] Write `README.md` (pitch, Mermaid architecture, how ranking works, stack, API table, local setup, credits, disclaimer, engineering notes from `PROJECT_SUMMARY.md`)
- [x] Visible "not medical advice" footer on every page of the UI (rule 8)
- [x] Fix `replit.md` drift (accurate parts moved into README, then the file was deleted)
- [x] Page `<title>` renamed from "Disease-Aware Recipe Substitution" to VitalSub
- [x] Cleanup list approved by owner and done (table below)
- [x] Live demo links in README: Vercel `se-project1-recipe-sub.vercel.app`, Render `se-project1-9tp3.onrender.com` (both checked live)
- [x] `pnpm run typecheck` passes (after `pnpm install --frozen-lockfile`: local `node_modules` was older than the committed lockfile)
- [x] `pnpm run build` passes
- [x] App runs locally: API dev server starts (via the new predev), `/api/healthz` returns ok directly and through the Vite proxy, UI loads and shows the footer. Not tested: DB-backed routes (no dev `DATABASE_URL` available here)

### Cleanup (approved and done)

| Path | Done | Notes |
|---|---|---|
| `attached_assets/` | deleted | Also removed the unused `@assets` alias in `artifacts/recipe-sub/vite.config.ts`. |
| `.replit`, `.replitignore`, `artifacts/*/.replit-artifact/` | deleted | Replit hosting config. |
| `replit.md` | deleted | Accurate parts are in the README. |
| `scripts/post-merge.sh` | deleted | Only used by Replit. |
| Replit Vite plugins | removed | From `recipe-sub/package.json`, the `pnpm-workspace.yaml` catalog, `vite.config.ts` and the lockfile. |
| `artifacts/mockup-sandbox/` | deleted | Nothing imported it. |
| `lib/integrations/*` workspace entry | removed | Folder did not exist. |
| `clear.ts`, `trial.code-workspace` | deleted | |
| `scripts/src/hello.ts` + `hello` script | deleted | `scripts/tsconfig.json` now typechecks `importers/` instead (found and fixed 2 `db` null checks). |
| `PROJECT_SUMMARY.md` | deleted | Folded into README. |
| `artifacts/api-server/scripts/ensure-port-free.ps1` | deleted | Replaced by `ensure-port-free.mjs`. |
| `substitution_dataset/archive (4)/` | renamed → `substitution_dataset/flavordb/` | Updated `flavor-engine.ts` (incl. the Render absolute path), both importers, `.gitignore`, README. Move your local gitignored dataset files there too. |
| `lib/db/migrate.ts` | fixed | No hard-coded fallback URL; requires `DATABASE_URL` and `ALLOW_DESTRUCTIVE=1`. |
| `lib/db/drop.js`, `lib/db/truncate.js`, `push-force` | guarded | `lib/db/destructive-guard.mjs` refuses unless `ALLOW_DESTRUCTIVE=1` and prints the target host. Also fixed `truncate.js` using `__dirname` in an ES module. |

### Notes for later phases
- Render has no health check path set; set it to `/api/healthz` once Phase 2 makes `/healthz` check the DB.
- Render builds `main` with `pnpm install --frozen-lockfile; pnpm run build`, so lockfile changes must be committed with the package.json change.

## Fixes between phases

- [x] `fix/auth-ux-toasts`: mount sonner `Toaster` (no message was ever shown), surface failed saves, friendly signup/login errors. Search stays login-only (owner decision). Tested locally; not yet tested against a real DB.
- [x] Removed unused `artifacts/api-server/src/lib/auth.ts` (mock login with a hard-coded admin password; nothing imported it). Owner approved.
- Found while testing the live API, for Phase 1 gold set: eggs → turtle/cockle, vegetable oil → olive oil alias, butter/oil → lard, salt → soy sauce, white rice → no result, recipe totals ignore quantities (1 tsp salt counted as 100 g).

## Phase 1 — Evaluation harness
- [x] `eval/gold.jsonl` (62 ingredients, all roles, labels independent of `substitutionsTable`, `needs_review: true`)
- [ ] Owner reviews gold labels
- [x] Scoring weights moved into one config object in `ml-engine.ts`
- [x] `eval/run-eval.ts` + `pnpm eval` (Hit@3, MRR, nDCG@5, bad-swap rate, coverage, LLM-fallback rate, p50/p95 latency)
- [x] Ablation flags `--no-flavor`, `--no-feedback`, `--nutrition-only`
- [x] Results saved to `eval/results/<timestamp>-<label>.json`
- [x] Baseline row in `docs/EVAL.md`, run against the Neon `dev` branch (read-only session)
- [x] Extras: `--concurrency` (fast quality runs), `--timing` (fixed 12-item latency set), DB-query counts per ingredient

## Phase 2 — Speed + observability
- [x] Batch candidate resolution (whole ingredient table loaded once, matched in memory with the old SQL rules)
- [x] Batch feedback averages (one `GROUP BY` query)
- [x] FlavorDB loaded once into a Map (it already was; now also warmed at startup)
- [x] Eval ranking metrics unchanged (`pnpm eval:compare`: 0 of 62 changed)
- [x] pino JSON logs with request id + per-stage timings
- [x] `/metrics` (`@prometheus-io/client`, the maintained successor of prom-client) + `/healthz` reports DB connectivity
- [x] Timeouts + single retry on OpenFoodFacts and LLM calls (worst-case time capped at the old value)
- [x] p95 before/after recorded in `docs/EVAL.md` (DB queries 620 → 3; latency 139.7 s → 1.7–3.8 s)

## Direction (agreed 2026-12-13)
VitalSub's difference from ChatGPT/LLMs: every suggestion is **chosen from and proven by USDA numbers**.
No hard-coded ingredient→substitute answers in the engine; fixes are general rules or data fixes. The LLM
never supplies numbers. If no swap meets the bar, the app says so instead of guessing.
Headline metric: **healthy + sensible** (FDA 25% nutrition win and not a bad swap), alongside Hit@3.

- [x] Nutrition-accuracy metrics in `pnpm eval` (nutrition wins, healthy + sensible) with a baseline

## Phase 3 — Recipe optimizer (plan: `PHASE3_RECIPE_OPTIMIZER.md`)
One branch per sub-step; typecheck + tests and a go-ahead after each.

### 3a — Quantities and units  (branch `phase-3a-quantities`)
- [x] Parse amounts: integers, decimals, `1/2`, `1 1/2`, `1-1/2`, `1½`, `½`, ranges (`2-3`, `2 to 3`), words (`a`, `one`, `half`, `dozen`)
- [x] Parse units: g, kg, mg, oz, lb, ml, l, tsp, tbsp, cup, fl oz, pint, quart, pinch, dash, handful, pieces and counted units (clove, slice, stalk, …); sizes; package weights (`1 (14 oz) can`); preparation notes
- [x] Grams from (1) exact mass units, (2) USDA SR Legacy household measures (`scripts/importers/usda-portions.ts` → 6,460 measures), (3) reviewed density / piece tables; every result carries a source and confidence, unknowns are flagged (`null`), never guessed
- [x] Flag ingredients whose database match looks wrong (honey → "honey roll sausage") instead of trusting it
- [x] LLM parser (temperature 0, Zod-validated, cached, prompt-injection guard, no invented ingredients) with the rule-based parser as fallback and test oracle; `recipe_parses_total` metric
- [x] Vitest set up at the root (`pnpm test`); unit tests for every unit, amount format and conversion path
- [x] ADR 0001 (LLM for language, code for math), ADR 0002 (gram sources), `docs/DATA.md`
- [x] Dev CLI: `pnpm --filter @workspace/api-server grams "<recipe>"`
- [ ] Human review of `piece-weights.json` (egg = 50 g, `needs_review: true`)

### 3a.5 — Fix ingredient matching  (branch `phase-3a5-ingredient-matching`)
- [x] Per-food `usda_foods` table from SR Legacy + Foundation (8,262 foods); lookups only use the 6,661 generic ones (no brands, restaurants, meals, baby food)
- [x] Matcher: reviewed table → plainest food named after the ingredient → no match (`services/matching/`)
- [x] Reviewed mapping for 223 common ingredients (`reviewed-matches.json`, all `needs_review: true`)
- [x] Candidates use their plainest food's nutrition instead of a group average; brand-only groups dropped
- [x] Alias fixes: oils no longer become olive oil; DB aliases that add or swap words are skipped ("maple syrup" ≠ "apple syrup")
- [x] Match eval (`pnpm eval:match`, `eval/match-gold.jsonl`): right group 41.9% → 100% (75.8% right food without the reviewed table)
- [x] Ranking eval: healthy + sensible 35.4% → 40.0%, bad swaps 37.4% → 32.4%, coverage 87% → 100%; Hit@3 unchanged at 22.6% (see EVAL.md for why)
- [x] ADR 0003; legacy matcher kept as fallback (`INGREDIENT_MATCHER=legacy`, `pnpm eval --legacy-matching`)
- [ ] Human review of `reviewed-matches.json` and `eval/match-gold.jsonl`
- [ ] Run `usda-foods` import on production (until then production keeps the old matcher)
- [ ] Embedding (pgvector) fallback for names the table and rules miss: waiting for approval (model download + pgvector)

### 3a.6 — Ranking from USDA food groups  (branch `phase-3a6-ranking`)
- [x] Food families from USDA food categories + first-word refinements + a few bridges (`services/ranking/families.ts`), replacing regex roles in the new path
- [x] Candidates = same-food variants + compatible-family neighbors with a similar energy shape + dataset swaps that stay in family (`candidates.ts`)
- [x] Hard healthier gate before scoring (FDA 25% rule, nothing meaningfully worse, must cut fat/sugar when that is what the food is mostly made of); "no good swap" placeholder when none pass
- [x] Readable names from USDA descriptions (`display-name.ts`): "Milk, nonfat, fluid, …" → "nonfat milk"
- [x] Nine reviewed matches moved from Foundation to complete SR Legacy foods (mayonnaise had no calories); match eval calories-ok 88.7% → 93.5%
- [x] Ranking eval: Hit@3 24.2% → 45.2%, bad swaps 31.8% → 19.2%, healthy + sensible 42.4% → 77.6%; latency unchanged
- [x] ADR 0004; legacy ranker kept (`SUBSTITUTE_RANKER=legacy`, `pnpm eval --legacy-ranking`); unit tests in `ranking.test.ts`
- [ ] Fats (18% Hit@3) and starches: cross-family swaps (applesauce for oil, cauliflower rice) need recipe context
- [ ] `/ingredients/:name/nutrition` still uses the old matcher; unknown foods show 0 kcal

### 3a.7 — Error analysis and fixes  (branch `phase-3a7-error-analysis`)
- [x] Read every failing eval item and sorted the 35 failures by root cause (`docs/ERROR_ANALYSIS.md`)
- [x] Biggest cause (14 items): the healthier gate couldn't see saturated fat or fiber. Imported both from USDA and switched to saturated fat (ADR 0005)
- [x] Same-group bonus (brown rice for white rice), not for meat or shelf-heading groups; the eval caught the first, broader version
- [x] Unknown nutrients shown as unknown everywhere (API, explanations, recipe totals, eval metric), never as 0
- [x] Recipe view compares the USDA-matched original with the USDA substitutes (it used the legacy catalog for the original)
- [x] Reasons cite only meaningful changes and lead with the deciding fact, quoting USDA numbers
- [x] Eval: Hit@3 45.2% → 56.5%, bad swaps 19.2% → 14.0%, fats and grains 18%/27% → 55%/55%; p95 latency ~0.8 s
- [x] Production: no import needed any more; the USDA foods ship with the API (`src/data/usda-foods.json`)
- [ ] Remaining failure types: B (similar numbers, different use), C (swap not in USDA), D (per 100 g vs per use)

### Carried over from the earlier Phase 3 plan
- [x] Fix ingredient lookup: prefer simple/raw USDA foods over branded or prepared rows (honey ≠ "honey roll sausage"), done in 3a.5
- [x] Import saturated fat and fiber from USDA (real values only), done in 3a.7 (`usda_foods`)
- [x] Role/compatibility from USDA food groups + nutrient shape instead of name regexes, done in 3a.6
- [x] Candidates = compatible food group + similar nutrient profile (no per-ingredient lists), done in 3a.6
- [x] Hard "healthier" bar before ranking (FDA 25% rule, nothing meaningfully worse); say "no good swap" when none qualify, done in 3a.6
- [ ] Use recipe quantities (1 tsp vs 2 cups) for real totals instead of 100 g per ingredient
- [ ] Each change measured with `pnpm eval` (healthy + sensible, Hit@3, bad-swap rate) and logged in `docs/EVAL.md`
- [ ] Later, only if the eval shows a gain: embeddings (pgvector) as an extra candidate source

## Phase 4 — Health goals, personalization and safety filters
- [ ] Health-goal picker: lower sugar / sodium / saturated fat / calories, more protein / fiber; ranking optimises the chosen goal
- [ ] Allergen/diet tags on ingredients (derived from USDA food groups, hand-check common ones)
- [ ] Hard filters before ranking + exclusion explanations
- [ ] Violation-rate metric in eval (must be 0)
- [ ] Goal and preference chips in UI, saved to profile

## Phase 5 — Security and robustness
- [ ] No `JWT_SECRET` default in production
- [ ] CORS allow-list
- [ ] Rate limits on `/analyze-recipe`, `/feedback`, `/signup`, `/login`
- [ ] Authenticated, de-duplicated, damped feedback + spam test
- [ ] LLM fallback: Zod validation, input cap, prompt-injection guard, cache
- [ ] Alias-map fixes (oils → olive oil etc.) + alias tests

## Phase 6 — Tests and CI
- [ ] Vitest unit tests for pure functions
- [ ] Integration tests for `/analyze-recipe` and auth
- [ ] GitHub Actions: install → typecheck → test → build (+ optional eval gate)
- [ ] CI badge in README

## Phase 7 — Demo and write-up
- [ ] `docs/ARCHITECTURE.md`
- [ ] Final `docs/EVAL.md` table + example queries
- [ ] README "Results" section + demo placeholder
- [ ] Resume bullets using only real numbers
