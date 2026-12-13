# VitalSub — healthier ingredient substitutes, explained

VitalSub is an ingredient substitution recommender. Type a recipe or a single ingredient
(`2 cups sugar, 1 tbsp butter, whole milk`) and it suggests healthier swaps that do the same
job in the dish. Each suggestion comes with a nutrition comparison, a plain-English "why this
works" explanation, and real products to buy from OpenFoodFacts. Under the hood it is a
retrieve → filter → rank pipeline over USDA nutrition data, a substitution dataset and FlavorDB
flavor profiles, with an LLM used only as a last-resort fallback.

> **Not medical advice.** VitalSub gives general nutrition information. Check with a doctor or
> registered dietitian before changing your diet for a health condition or allergy.

**Live demo:** [se-project1-recipe-sub.vercel.app](https://se-project1-recipe-sub.vercel.app) ·
API health check: [se-project1-9tp3.onrender.com/api/healthz](https://se-project1-9tp3.onrender.com/api/healthz)
(the API is on Render's free plan, so the first request after a quiet spell can take ~1 minute to wake it)

<!-- Screenshots: add docs/img/home.png and docs/img/results.png, then reference them here. -->
_Screenshots coming soon._

---

## Results

Measured on a 62-ingredient labelled set (`eval/gold.jsonl`) with `pnpm eval`. Every number
comes from a saved run in `eval/results/`; method and caveats in [`docs/EVAL.md`](docs/EVAL.md).

| | Baseline (Phase 1) | Now |
|---|---|---|
| Hit@3 (an acceptable swap in the top 3) | 22.6% | **56.5%** |
| MRR | 0.188 | **0.485** |
| Bad-swap rate (top-3 items that are wrong or change the food's role) | 37.4% | **14.0%** |
| Ingredients with ranked results | 87.1% | **100%** |
| DB queries per ingredient (p95) | 620 | **3–4** |
| Latency per ingredient, p95 (12 common ingredients, warm) | 139.7 s | **0.8 s** |

How it got there: [`docs/EVAL.md`](docs/EVAL.md) has a row per change, and
[`docs/ERROR_ANALYSIS.md`](docs/ERROR_ANALYSIS.md) shows how the failures were found, sorted by
cause and fixed. The labels are drafts still awaiting human review, and 62 items is a small
set (one item = 1.6 points).

## Architecture

```mermaid
flowchart LR
    U[User] --> FE["React 19 + Vite frontend<br/>(Vercel)"]
    FE -->|"POST /api/analyze-recipe"| API["Express 5 API<br/>(Render)"]
    FE -->|"GET /api/brands/:name"| API

    subgraph Pipeline["Substitution pipeline (artifacts/api-server/src/services)"]
        P1["parse + normalize<br/>normalizer.ts"] --> P2["candidate generation<br/>direct pairs + category/role neighbours"]
        P2 --> P3["filters<br/>role match, same-root, unhealthy swap"]
        P3 --> P4["scoring<br/>ml-engine.ts + flavor-engine.ts"]
        P4 --> P5["explanations<br/>explanation-engine.ts"]
        P4 -. "no candidates" .-> LLM["LLM fallback<br/>ai-engine.ts"]
    end

    API --> P1
    P2 <--> DB[("Postgres (Neon)<br/>ingredients, nutrition,<br/>substitutions, feedback, users")]
    P4 <--> DB
    P4 <--> FDB[["FlavorDB mapping<br/>(JSON file)"]]
    LLM <--> NV["NVIDIA API<br/>(Gemma, OpenAI-compatible)"]
    API --> BR["brandService.ts"] <--> OFF["OpenFoodFacts API"]
    BR <--> DB
```

## How ranking works

For each ingredient (`substitution-engine.ts`, `services/matching/`, `services/ranking/`):

1. **Match to one real food.** Strip quantities and units, then match the name to one generic
   USDA food (8,262 SR Legacy + Foundation foods; brands, restaurant food and mixed dishes
   excluded). A reviewed table covers the ~220 most common ingredients; the rest use a lexical
   matcher that prefers the plainest, rawest entry (honey → "Honey", not "honey roll sausage").
   See [ADR 0003](docs/decisions/0003-ingredient-matching.md).
2. **Generate candidates** from three sources:
   - *variants*: lighter versions of the same food ("Milk, nonfat" for whole milk);
   - *neighbors*: the plainest food of each kind in a compatible **food family**, built from
     USDA's own food categories (dairy, oil, grain, sweetener, …) with a few bridges cooks use
     (butter ↔ yogurt, ground beef → lentils); and
   - *direct pairs* from a substitution dataset, kept only if the family is compatible.
3. **Hard filters before ranking.** The swap must be **healthier by a public standard**: FDA's
   25% "reduced" rule on calories, sugar, sodium or saturated fat, or meaningfully more fiber,
   with nothing meaningfully worse. It must not be a waterier form (syrup for sugar, cooked
   for dry), a rare or processing-only food. If nothing passes, the app says there is no good
   swap instead of guessing. See [ADR 0004](docs/decisions/0004-ranking-from-usda-groups.md)
   and [ADR 0005](docs/decisions/0005-saturated-fat-and-fiber.md).
4. **Score (0–100).** A weighted blend in `ml-engine.ts → scoreSubstitute`: health improvement
   (35%), nutrition similarity (35%), user feedback (20%), flavor similarity from FlavorDB
   (10%), plus a small bonus for the same kind of food (brown rice for white rice).
5. **Explain with real numbers.** Each reason cites only meaningful changes, read from USDA
   ("Olive oil has 65% less saturated fat than lard (13.8g vs 39.2g per 100g)"). A nutrient
   USDA didn't measure is shown as unknown, never as 0.

Every change to these steps is measured with the eval harness before it is kept.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite, TypeScript, Tailwind CSS, shadcn/ui (Radix), Framer Motion, TanStack Query |
| Backend | Node 24, Express 5, TypeScript, esbuild bundle |
| Database | PostgreSQL on Neon, Drizzle ORM |
| Auth | bcryptjs password hashing + JWT |
| Data | USDA FoodData Central (Foundation + SR Legacy), substitution pairs dataset, FlavorDB mapping, OpenFoodFacts |
| AI | NVIDIA API (Gemma) through the OpenAI SDK, fallback only |
| API contract | OpenAPI (`lib/api-spec/openapi.yaml`) → Orval → Zod schemas + React Query hooks |
| Monorepo | pnpm workspaces |
| Hosting | Vercel (frontend), Render (API) |

## Repository layout

```
artifacts/api-server/   Express API (routes/, services/ = the recommender pipeline)
artifacts/recipe-sub/   React frontend
lib/db/                 Drizzle schema, DB connection, seed script
lib/api-spec/           OpenAPI spec + Orval config (source of truth for API types)
lib/api-zod/            generated Zod schemas      (do not hand-edit)
lib/api-client-react/   generated React Query hooks (do not hand-edit)
scripts/importers/      USDA, alias and substitution-pair importers used by the seed
substitution_dataset/   FlavorDB mapping (the larger datasets are gitignored)
docs/                   progress checklist, eval results (from Phase 1)
```

## API

| Method & path | Auth | Purpose |
|---|---|---|
| `GET /api/healthz` | – | Health check; also reports whether the database answers (503 if not) |
| `GET /metrics` | Bearer `METRICS_TOKEN` (off in production without one) | Prometheus metrics: request latency, pipeline stages, LLM fallbacks/errors, brand-cache hits |
| `POST /api/analyze-recipe` | – | Parse a recipe and return ranked substitutes + nutrition totals |
| `GET /api/ingredients` | – | List ingredients |
| `GET /api/ingredients/:name/substitutes` | – | Substitutes for one ingredient |
| `GET /api/ingredients/:name/nutrition` | – | Nutrition for one ingredient |
| `POST /api/feedback` | – | Rate a substitution (feeds the ranking) |
| `GET /api/brands/:substituteName` | – | Product picks: best overall, cleanest, budget |
| `POST /api/signup`, `POST /api/login`, `POST /api/logout`, `GET /api/me` | – / JWT | Accounts |
| `GET/POST/DELETE /api/favorites` | JWT | Favorite substitutes |
| `GET/POST /api/recipes`, `DELETE /api/recipes/:id` | JWT | Saved recipes |
| `GET/POST /api/history`, `POST /api/history/batch` | JWT | Substitution history |

## Running locally

Requirements: **Node 24** and **pnpm** (`corepack enable` gives you the pinned version).
npm and yarn are blocked by the `preinstall` script.

```bash
pnpm install

# 1. Environment files (names are listed in each .env.example; never commit the real .env)
cp .env.example .env                                         # DATABASE_URL for DB scripts
cp artifacts/api-server/.env.example artifacts/api-server/.env   # DATABASE_URL, JWT_SECRET, NVIDIA_API_KEY, PORT
cp artifacts/recipe-sub/.env.example artifacts/recipe-sub/.env   # optional

# 2. Database — point DATABASE_URL at a *dev* database (e.g. a Neon dev branch), never production
pnpm --filter @workspace/db push     # create/update tables from the Drizzle schema
pnpm --filter @workspace/db seed     # WARNING: truncates the ingredient tables, then imports the datasets

# 3. Run
pnpm --filter @workspace/api-server dev    # API on http://localhost:4000
pnpm --filter ./artifacts/recipe-sub dev   # UI on http://localhost:5173 (proxies /api to :4000)
```

The seed needs dataset files that are too large for git and are gitignored:
`foundations_food/…foundation_food_csv…/`, `sr_legacy/…sr_legacy_food_csv…/` (USDA FoodData
Central), and `substitution_dataset/flavordb/substitution_pairs.json` +
`original_to_processed_mapping.csv`. Without them you can still run the API against an
already-seeded database. (If you have these files from before, they used to live in
`substitution_dataset/archive (4)/`; move them to `substitution_dataset/flavordb/`.)

Scripts that wipe data (`lib/db/drop.js`, `lib/db/truncate.js`, `lib/db/migrate.ts`,
`pnpm --filter @workspace/db push-force`) refuse to run unless `ALLOW_DESTRUCTIVE=1` is set, and
print the database host they would touch. Only ever set it for a dev database.

Other commands:

```bash
pnpm run typecheck   # typecheck every package
pnpm run build       # typecheck + build everything
pnpm eval            # score ranking quality on the labelled set (see docs/EVAL.md)
pnpm eval:compare <before.json> <after.json>   # diff two saved eval runs item by item
```

**Observability.** The API writes one JSON log line per request (request id, route, status,
duration; secrets redacted), plus one line per `/analyze-recipe` call with the time spent in each
pipeline stage. Send an `X-Request-Id` header to trace a request; the response echoes it.
`GET /metrics` serves Prometheus metrics; in production it is off unless `METRICS_TOKEN` is set, and then needs that Bearer token.
Calls to OpenFoodFacts and the LLM have timeouts and one retry, and fail soft: no brand picks or no
AI suggestion, never a failed request.

## Roadmap

Tracked in [`docs/PROGRESS.md`](docs/PROGRESS.md):

0. Hygiene + README (this change)
1. Evaluation harness — Hit@3, MRR, nDCG@5, bad-swap rate, coverage, latency, with ablations
2. Speed + observability — remove N+1 queries, structured logs, `/metrics`
3. Embedding retrieval (pgvector) as a second candidate source
4. Allergen and diet filters, personalised from the user profile
5. Security — no default secrets, CORS allow-list, rate limits, damped feedback, safer LLM fallback
6. Unit/integration tests and CI
7. Architecture write-up and final results

Future work (out of scope for now): an agent that adds the chosen products to a grocery cart.

## Engineering notes

**Email OTP on Render.** Signup originally sent a one-time code with Nodemailer over Gmail SMTP.
It worked locally but timed out on Render, because the platform blocks outbound SMTP ports. We
moved to Brevo SMTP, then the Brevo REST API, then the Resend API (HTTPS instead of SMTP). In the
end we removed OTP and use direct name/email/password signup, which removed an external failure
point from the most important flow. Lesson: check the hosting platform's network policy before
picking a protocol.


## Disclaimer

VitalSub provides general nutrition information for educational purposes. It is not a medical
device and does not give medical, dietary or allergy advice. Nutrition values come from public
datasets and may be incomplete or wrong. Always read product labels and consult a qualified
professional for health decisions.
