/**
 * VitalSub ranking eval.  Run:  pnpm eval [flags]
 *
 * Scores the real substitution pipeline (normalize → candidates → filters → ranking)
 * against the hand-labelled set in eval/gold.jsonl, and saves the result to
 * eval/results/<timestamp>-<label>.json.
 *
 * Flags (ablations show what each signal contributes):
 *   --no-flavor       drop the FlavorDB signal and its bonus
 *   --no-feedback     drop the user-feedback signal (and skip its DB lookups)
 *   --nutrition-only  keep only health improvement + nutrition similarity
 *   --legacy-matching use the old name-group matcher instead of the USDA food matcher
 *   --legacy-ranking  keep the USDA matcher but rank with the old name-group ranker
 *   --concurrency <n> run n ingredients in parallel (fast; latency is not measured)
 *   --timing          run only the fixed 12-item set in eval/timing-set.json, one at a
 *                     time, to measure latency and DB queries per ingredient
 *   --only <name>     run a single gold ingredient (debugging)
 *   --label <text>    name for the saved result file (default: the mode)
 *   --no-save         print only
 *
 * Safety: the DB session is forced read-only, and the paid LLM fallback is never called.
 */
import fs from "node:fs";
import path from "node:path";
import {
  type GoldItem,
  badSwapReason,
  hitAtK,
  isRelevant,
  mean,
  ndcgAtK,
  nutritionVerdict,
  percentile,
  reciprocalRank,
} from "./metrics";

// Force every DB transaction in this process to be read-only, before the pool is created.
process.env.PGOPTIONS = `${process.env.PGOPTIONS ?? ""} -c default_transaction_read_only=on`.trim();

const ROOT = path.resolve(import.meta.dirname, "..");

// ─── CLI ────────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const has = (flag: string) => args.includes(flag);
const valueOf = (flag: string) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

type Mode = "baseline" | "no-flavor" | "no-feedback" | "nutrition-only";
const mode: Mode = has("--nutrition-only")
  ? "nutrition-only"
  : has("--no-flavor")
    ? "no-flavor"
    : has("--no-feedback")
      ? "no-feedback"
      : "baseline";
const label = valueOf("--label") ?? (has("--timing") ? `${mode}-timing` : mode);
const only = valueOf("--only");
// --concurrency N runs N ingredients at once. Quality metrics are unaffected, but
// per-item latency and query counts are then meaningless, so they are left out.
const concurrency = Math.max(1, Number(valueOf("--concurrency") ?? 1) || 1);
const timed = concurrency === 1;
const timingOnly = has("--timing");

// ─── MAIN ───────────────────────────────────────────────────────────────────

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set. Put your Neon *dev branch* URL in the repo-root .env.");
    process.exit(1);
  }

  // Imported after PGOPTIONS is set, so the DB pool picks it up.
  const engine = await import("../artifacts/api-server/src/services/substitution-engine");
  const { DEFAULT_SCORING_WEIGHTS } = await import("../artifacts/api-server/src/services/ml-engine");
  if (has("--legacy-matching")) engine.setMatcherMode("legacy");
  if (has("--legacy-ranking")) engine.setRankerMode("legacy");
  const { normalizeIngredient } = await import("../artifacts/api-server/src/services/normalizer");
  const { flavorSimilarity } = await import("../artifacts/api-server/src/services/flavor-engine");

  // Count DB round trips. Latency depends on how far this machine is from the DB;
  // the query count doesn't, so it's the fairer number for comparing speed fixes.
  // (Same module instance as the engine's "@workspace/db": the workspace link resolves here.)
  const { pool } = await import("../lib/db/src/index");
  if (!pool) throw new Error("Database unavailable");
  let queryCount = 0;
  const originalQuery = pool.query.bind(pool) as (...a: unknown[]) => unknown;
  (pool as unknown as { query: (...a: unknown[]) => unknown }).query = (...a: unknown[]) => {
    queryCount++;
    return originalQuery(...a);
  };

  // Refuse to run unless the session really is read-only; show which Neon branch we hit.
  const info = await engine.getDbSessionInfo();
  if (queryCount === 0) throw new Error("Query counter is not attached to the engine's DB pool.");
  if (!info.readOnly) throw new Error("DB session is not read-only; refusing to run.");
  console.log(`DB: read-only, neon branch=${info.neonBranch ?? "(unknown)"}`);

  // Ablation settings. Removing a signal sets its weight to 0 without re-scaling the
  // others, so each row answers "what does the score lose without this term?".
  const W = DEFAULT_SCORING_WEIGHTS;
  const options = {
    baseline: { weights: W },
    "no-flavor": { weights: { ...W, flavor: 0, flavorBonus: 0 }, useFlavor: false },
    "no-feedback": { weights: { ...W, feedback: 0 }, useFeedback: false },
    "nutrition-only": {
      weights: { ...W, flavor: 0, feedback: 0, directBonus: 0, roleBonus: 0, flavorBonus: 0, sameFoodBonus: 0 },
      useFlavor: false,
      useFeedback: false,
    },
  }[mode];

  const timingSet: string[] = JSON.parse(
    fs.readFileSync(path.join(ROOT, "eval", "timing-set.json"), "utf8"),
  ).ingredients;
  if (timingOnly && !timed) throw new Error("--timing must run one at a time; drop --concurrency.");

  const gold: GoldItem[] = fs
    .readFileSync(path.join(ROOT, "eval", "gold.jsonl"), "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line))
    .filter((item: GoldItem) => !only || item.ingredient === only)
    .filter((item: GoldItem) => !timingOnly || timingSet.includes(item.ingredient));
  if (gold.length === 0) throw new Error(`No gold items${only ? ` named "${only}"` : ""}.`);

  // Warm the one-time caches (alias table, FlavorDB file, food index) so they don't land on
  // item #1. The server does the same at startup (warmSubstitutionCaches in index.ts).
  await normalizeIngredient("warm up");
  await flavorSimilarity("sugar", "honey");
  await engine.warmSubstitutionCaches();

  console.log(`Mode: ${mode} · ${gold.length} items\n`);
  const perItem: ItemResult[] = [];

  const runOne = async (item: GoldItem): Promise<ItemResult> => {
    // Timed runs clear the per-term lookup cache so every item pays its own DB cost
    // and results don't depend on the order of the gold file.
    if (timed) engine.invalidateSubstitutionCaches();
    const queriesBefore = queryCount;
    const started = performance.now();
    const { normalized, substitutes, diagnostics } = await engine.rankIngredientForEval(item.ingredient, {
      ...options,
      allowLlmFallback: false,
    });
    const latencyMs = performance.now() - started;
    const dbQueries = queryCount - queriesBefore;

    // Placeholder ("Any X alternative") and invalid markers are not real results.
    const ranked = diagnostics.usedFallback ? [] : substitutes;
    const relevance = ranked.map((s) => (isRelevant(s.name, item) ? 1 : 0));
    const top3 = ranked.slice(0, 3).map((s) => ({
      name: s.name,
      score: s.score,
      relevant: isRelevant(s.name, item),
      bad: badSwapReason({ name: s.name, sugar: s.nutrition.sugar }, item, diagnostics.origNutrition.sugar),
      nutrition: nutritionVerdict(diagnostics.origNutrition, s.nutrition),
    }));

    const result: ItemResult = {
      ingredient: item.ingredient,
      role: item.role,
      normalized,
      resolvedTo: diagnostics.originalName,
      engineRole: diagnostics.origRole,
      candidates: diagnostics.candidateCount,
      usedFallback: diagnostics.usedFallback,
      latencyMs: timed ? Math.round(latencyMs) : null,
      dbQueries: timed ? dbQueries : null,
      top: ranked.map((s) => ({ name: s.name, score: s.score, relevant: isRelevant(s.name, item) })),
      top3,
      hit3: hitAtK(relevance, 3),
      rr: reciprocalRank(relevance),
      ndcg5: ndcgAtK(relevance, 5, item.acceptable.length),
    };

    const shown = top3.map((t) => `${t.relevant ? "✓" : t.bad ? "✗" : "·"} ${t.name}`).join(" | ") || "(no result)";
    const timing = timed ? `${String(Math.round(latencyMs)).padStart(6)} ms ${String(dbQueries).padStart(4)} q` : "";
    console.log(`${item.ingredient.padEnd(18)} ${timing}  ${shown}`);
    return result;
  };

  if (timed) {
    for (const item of gold) perItem.push(await runOne(item));
  } else {
    // Simple worker pool; results are stored by index so the file order is kept.
    const results: ItemResult[] = new Array(gold.length);
    let next = 0;
    const worker = async () => {
      while (next < gold.length) {
        const i = next++;
        results[i] = await runOne(gold[i]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, gold.length) }, worker));
    perItem.push(...results);
  }


  // ─── AGGREGATE ──────────────────────────────────────────────────────────
  const top3All = perItem.flatMap((r) => r.top3);
  const latencies = perItem.map((r) => r.latencyMs ?? 0);
  const queries = perItem.map((r) => r.dbQueries ?? 0);
  const summary = {
    items: perItem.length,
    hitAt3: mean(perItem.map((r) => r.hit3)),
    mrr: mean(perItem.map((r) => r.rr)),
    ndcgAt5: mean(perItem.map((r) => r.ndcg5)),
    badSwapRate: top3All.length ? top3All.filter((t) => t.bad).length / top3All.length : 0,
    badSwapReasons: countBy(top3All.filter((t) => t.bad).map((t) => t.bad as string)),
    // Nutrition accuracy: share of top-3 items that meet FDA's 25% bar without making
    // another key nutrient worse. Items with missing nutrition count as not a win.
    nutritionWinRate: top3All.length ? top3All.filter((t) => t.nutrition.win).length / top3All.length : 0,
    nutritionUnknown: top3All.filter((t) => t.nutrition.unknown).length,
    // The headline: healthier by the numbers AND not a bad swap (wrong role, unacceptable, more sugar).
    healthyAndSensibleRate: top3All.length ? top3All.filter((t) => t.nutrition.win && !t.bad).length / top3All.length : 0,
    itemsWithNutritionWin: mean(perItem.map((r) => (r.top3.some((t) => t.nutrition.win) ? 1 : 0))),
    coverage: mean(perItem.map((r) => (r.top.length > 0 ? 1 : 0))),
    llmFallbackRate: mean(perItem.map((r) => (r.usedFallback ? 1 : 0))),
    resolvedRate: mean(perItem.map((r) => (r.resolvedTo ? 1 : 0))),
    timed,
    latencyP50Ms: timed ? percentile(latencies, 50) : null,
    latencyP95Ms: timed ? percentile(latencies, 95) : null,
    dbQueriesP50: timed ? percentile(queries, 50) : null,
    dbQueriesP95: timed ? percentile(queries, 95) : null,
    dbQueriesTotal: timed ? queries.reduce((a, b) => a + b, 0) : null,
    hitAt3ByRole: Object.fromEntries(
      [...new Set(perItem.map((r) => r.role))].map((role) => {
        const rows = perItem.filter((r) => r.role === role);
        return [role, { items: rows.length, hitAt3: mean(rows.map((r) => r.hit3)) }];
      }),
    ),
  };

  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  console.log(`
── ${label} ─────────────────────────────
Hit@3            ${pct(summary.hitAt3)}
MRR              ${summary.mrr.toFixed(3)}
nDCG@5           ${summary.ndcgAt5.toFixed(3)}
Bad-swap rate    ${pct(summary.badSwapRate)}  ${JSON.stringify(summary.badSwapReasons)}
Healthy+sensible ${pct(summary.healthyAndSensibleRate)} of top-3 items (nutrition win and not a bad swap)
Nutrition wins   ${pct(summary.nutritionWinRate)} of top-3 items (FDA 25% rule; ${summary.nutritionUnknown} with missing nutrition) · ${pct(summary.itemsWithNutritionWin)} of ingredients have one
Coverage         ${pct(summary.coverage)}
LLM-fallback     ${pct(summary.llmFallbackRate)}  (LLM not called during eval)
Resolved in DB   ${pct(summary.resolvedRate)}
${timed
    ? `Latency p50/p95  ${summary.latencyP50Ms} / ${summary.latencyP95Ms} ms\nDB queries p50/p95  ${summary.dbQueriesP50} / ${summary.dbQueriesP95} per ingredient (total ${summary.dbQueriesTotal})`
    : `Latency          not measured (--concurrency ${concurrency})`}
By role (Hit@3)  ${Object.entries(summary.hitAt3ByRole).map(([r, v]) => `${r} ${pct(v.hitAt3)} (${v.items})`).join(", ")}`);

  if (!has("--no-save")) {
    const dir = path.join(ROOT, "eval", "results");
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(dir, `${stamp}-${label}.json`);
    fs.writeFileSync(
      file,
      JSON.stringify({ label, mode, ranAt: new Date().toISOString(), neonBranch: info.neonBranch, weights: options.weights, summary, perItem }, null, 2),
    );
    console.log(`\nSaved ${path.relative(ROOT, file)}`);
  }
}

interface ItemResult {
  ingredient: string;
  role: string;
  normalized: string;
  resolvedTo: string | null;
  engineRole: string;
  candidates: number;
  usedFallback: boolean;
  latencyMs: number | null; // null when run with --concurrency
  dbQueries: number | null;
  top: { name: string; score: number; relevant: boolean }[];
  top3: {
    name: string;
    score: number;
    relevant: boolean;
    bad: string | null;
    nutrition: { win: boolean; unknown: boolean; reduced: string[]; worse: string[] };
  }[];
  hit3: number;
  rr: number;
  ndcg5: number;
}

function countBy(values: string[]): Record<string, number> {
  return values.reduce<Record<string, number>>((acc, v) => ({ ...acc, [v]: (acc[v] ?? 0) + 1 }), {});
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
