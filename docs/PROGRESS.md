# VitalSub improvement checklist

Tracks the phased plan from `CLAUDE.md`. Each phase is one branch / PR. A phase is only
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
- [x] Fix `replit.md` drift (accurate parts moved into README; file marked as outdated, deletion proposed below)
- [x] Page `<title>` renamed from "Disease-Aware Recipe Substitution" to VitalSub
- [x] Propose cleanup list (below) — **not done yet, waiting for OK**
- [~] Live demo links for the README (need the Vercel + Render URLs from the owner)
- [x] `pnpm run typecheck` passes (after `pnpm install --frozen-lockfile`: local `node_modules` was older than the committed lockfile)
- [x] `pnpm run build` passes
- [x] App runs locally: API dev server starts (via the new predev), `/api/healthz` returns ok directly and through the Vite proxy, UI loads and shows the footer. Not tested: DB-backed routes (no dev `DATABASE_URL` available here)

### Cleanup proposal (waiting for OK — nothing below has been deleted or renamed)

| Path | Proposal | Why |
|---|---|---|
| `attached_assets/` | delete | Only holds the original app-generation prompt. Also drop the unused `@assets` alias in `artifacts/recipe-sub/vite.config.ts`. |
| `.replit`, `.replitignore`, `artifacts/*/.replit-artifact/` | delete | Replit hosting config; app is deployed on Vercel + Render. |
| `replit.md` | delete | Describes disease rules / `GET /diseases` that no longer exist. Accurate parts are now in the README. |
| `scripts/post-merge.sh` | delete | Only used by Replit's `[postMerge]` hook. |
| Replit Vite plugins (`@replit/vite-plugin-*`) | remove from `artifacts/recipe-sub/package.json`, `pnpm-workspace.yaml` catalog and `vite.config.ts` | Only load when `REPL_ID` is set. |
| `artifacts/mockup-sandbox/` | delete | Replit scaffold, nothing imports it. |
| `lib/integrations/*` entry in `pnpm-workspace.yaml` | remove | Folder does not exist. |
| `clear.ts` (repo root) | delete | Ad-hoc `TRUNCATE` script; `lib/db/seed.ts` already truncates. Destructive and easy to run by mistake. |
| `trial.code-workspace` | delete | Personal editor file. |
| `scripts/src/hello.ts` + `hello` script | delete | Template placeholder. |
| `PROJECT_SUMMARY.md` | delete | Folded into README (OTP/SMTP story is under "Engineering notes"). |
| `artifacts/api-server/scripts/ensure-port-free.ps1` | delete | Replaced by the cross-platform `ensure-port-free.mjs`; no longer referenced. |
| `substitution_dataset/archive (4)/` | rename → `substitution_dataset/flavordb/` | Readable path. Update `flavor-engine.ts`, `scripts/importers/aliases.ts` + `substitutions.ts`, and the `.gitignore` exception. Your local copies of the gitignored dataset files in that folder must move too. |
| `lib/db/migrate.ts` | keep, but drop the hard-coded local fallback URL (contains a local password) | Fail with a clear message if `DATABASE_URL` is missing. |
| `lib/db/drop.js`, `lib/db/truncate.js`, `push-force` | keep, add a guard that refuses to run unless `ALLOW_DESTRUCTIVE=1` | Protect the production Neon DB. |

## Phase 1 — Evaluation harness
- [ ] `eval/gold.jsonl` (~60 ingredients, all roles, labels independent of `substitutionsTable`, `needs_review: true`)
- [ ] Owner reviews gold labels
- [ ] Scoring weights moved into one config object in `ml-engine.ts`
- [ ] `eval/run-eval.ts` + `pnpm eval` (Hit@3, MRR, nDCG@5, bad-swap rate, coverage, LLM-fallback rate, p50/p95 latency)
- [ ] Ablation flags `--no-flavor`, `--no-feedback`, `--nutrition-only`
- [ ] Results saved to `eval/results/<timestamp>.json`
- [ ] Baseline row in `docs/EVAL.md`, run against a dev DB (not production)

## Phase 2 — Speed + observability
- [ ] Batch candidate resolution (one `IN (...)` query)
- [ ] Batch feedback averages (one `GROUP BY` query)
- [ ] FlavorDB loaded once into a Map
- [ ] Eval ranking metrics unchanged (proved in PR)
- [ ] pino JSON logs with request id + per-stage timings
- [ ] `/metrics` (prom-client) + `/healthz` reports DB connectivity
- [ ] Timeouts + single retry on OpenFoodFacts and LLM calls
- [ ] p95 before/after recorded in `docs/EVAL.md`

## Phase 3 — Embedding retrieval
- [ ] pgvector + `embedding` column + HNSW index (dev DB first)
- [ ] `scripts/embed-ingredients.ts` (local MiniLM, swappable provider)
- [ ] Top-K neighbours merged into candidates; `embeddingSimilarity` signal
- [ ] Eval with/without `--no-embeddings`; keep or drop decision documented
- [ ] Stretch: learned weights row

## Phase 4 — Personalization and safety filters
- [ ] Allergen/diet tags on ingredients (hand-check common ones)
- [ ] Hard filters before ranking + exclusion explanations
- [ ] Violation-rate metric in eval (must be 0)
- [ ] Preference chips in UI, saved to profile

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
