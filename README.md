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

For each ingredient in the recipe (`substitution-engine.ts → findSubstitutes`):

1. **Normalize.** Strip quantities and units (`2 cups`, `1 tbsp`), apply an alias map plus
   aliases stored in the DB, and resolve the name to the best-matching row in the `ingredients`
   table using a small lexical score (exact match > prefix > substring, with penalties for long
   or "prepared/commercial" names).
2. **Generate candidates.** Two sources, merged:
   - *direct pairs* from the `substitutions` table (with a dataset confidence), and
   - *neighbours*: other ingredients in the same USDA category or functional role.
3. **Filter.** Drop candidates that:
   - play a different culinary role (sweetener, dairy, fat, thickener, seasoning, other — inferred from the name and category),
   - are the same root ingredient (`garlic` → `garlic powder`), or a nut/seed butter offered for a cooking fat,
   - are clearly *less* healthy (e.g. a sweetener swap with more sugar).
4. **Score (0–100).** A weighted blend in `ml-engine.ts → scoreSubstitute`:

   | Signal | Weight | What it measures |
   |---|---|---|
   | Health improvement | 35% | Lower calories, sugar, sodium and fat, more protein (tanh-smoothed deltas) |
   | Nutrition similarity | 35% | Cosine similarity of the 6-number nutrition vectors |
   | User feedback | 20% | Average star rating for this (ingredient, substitute) pair; neutral if none |
   | Flavor similarity | 10% | Same FlavorDB flavor profile |
   | Bonuses | +3 to +5 | Verified direct pair, same functional role, shared flavor profile |

   The score is then scaled by the dataset confidence for direct pairs and nudged by
   role-specific rules (e.g. zero-calorie sweeteners up, high-sugar syrups down).
5. **Explain.** `explanation-engine.ts` turns the nutrition deltas into a short reason and a
   list of improvements ("35% less sugar"). The top 6 are returned.
6. **Fallback.** Only if nothing survives the filters, the LLM is asked for one substitute.

These weights are hand-tuned today. The roadmap below adds an evaluation harness so every
change to ranking is measured instead of guessed.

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

## Team

Built by Team 12 for a Software Engineering course: **Moneesh**, **Pranav Parimi**, **Nitesh N**.

## Disclaimer

VitalSub provides general nutrition information for educational purposes. It is not a medical
device and does not give medical, dietary or allergy advice. Nutrition values come from public
datasets and may be incomplete or wrong. Always read product labels and consult a qualified
professional for health decisions.
