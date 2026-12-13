/**
 * Ingredient-matching eval.  Run:  pnpm eval:match [--no-save]
 *
 * For each ingredient in eval/match-gold.jsonl, asks the engine which food it
 * resolves to (the same path /analyze-recipe uses) under three matchers:
 *   legacy        the old substring search over name groups, with averaged nutrition
 *   usda-lexical  the USDA food matcher without the reviewed table
 *   usda          the USDA food matcher with the reviewed table (what production uses)
 *
 * Metrics:
 *   right food     the matched USDA food fits the gold's `acceptable` pattern
 *                  (or, when the gold says "no USDA food", nothing is matched)
 *   right group    the matched name group contains an acceptable food. This is the
 *                  only fair test for "legacy", which matches groups, not foods.
 *   calories ok    calories within 15% of the right food's (the median over the
 *                  acceptable foods): did averaging or a wrong match skew nutrition?
 *
 * Labels in match-gold.jsonl are hand-written patterns over USDA descriptions
 * (needs_review: true). They are independent of the matcher's code, but the reviewed
 * table was written by the same person, so "usda" is close to 100% by construction;
 * "usda-lexical" is the honest number for names outside the table.
 *
 * Safety: the DB session is read-only. No LLM is called.
 */
import fs from "node:fs";
import path from "node:path";

process.env.PGOPTIONS = `${process.env.PGOPTIONS ?? ""} -c default_transaction_read_only=on`.trim();

const ROOT = path.resolve(import.meta.dirname, "..");
const save = !process.argv.includes("--no-save");
const CALORIE_TOLERANCE = 0.15;

interface MatchGold {
  ingredient: string;
  acceptable: string; // regex over USDA descriptions, case-insensitive; "" = no USDA food exists
  needs_review: boolean;
  notes?: string;
}

interface Food {
  fdc_id: number;
  description: string;
  group_name: string;
  calories: number | null;
}

type Mode = "legacy" | "usda-lexical" | "usda";

interface MatchItem {
  ingredient: string;
  group: string | null;
  description: string | null;
  fdcId: number | null;
  method: string;
  rightFood: boolean | null;
  rightGroup: boolean;
  caloriesOk: boolean;
  calories: number | null;
  referenceCalories: number | null;
}
const MODES: Mode[] = ["legacy", "usda-lexical", "usda"];

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set. Use the Neon *dev branch* URL.");
    process.exit(1);
  }
  const engine = await import("../artifacts/api-server/src/services/substitution-engine");
  const { pool } = await import("../lib/db/src/index");

  const gold: MatchGold[] = fs
    .readFileSync(path.join(ROOT, "eval/match-gold.jsonl"), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));

  const foods: Food[] = (await pool!.query("select fdc_id, description, group_name, calories from usda_foods where generic")).rows;
  const accepts = (g: MatchGold) => (g.acceptable ? new RegExp(g.acceptable, "i") : null);
  const reference = new Map<string, { groups: Set<string>; calories: number | null; count: number }>();
  for (const g of gold) {
    const rx = accepts(g);
    const ok = rx ? foods.filter((f) => rx.test(f.description)) : [];
    if (rx && !ok.length) console.warn(`gold pattern for '${g.ingredient}' matches no USDA food: ${g.acceptable}`);
    reference.set(g.ingredient, {
      groups: new Set(ok.map((f) => f.group_name)),
      calories: median(ok.map((f) => f.calories).filter((c): c is number => c != null)),
      count: ok.length,
    });
  }

  const perMode: Record<string, MatchItem[]> = {};
  const summary: Record<string, { rightFood: number | null; rightGroup: number; caloriesOk: number; matched: number }> = {};

  for (const mode of MODES) {
    engine.setMatcherMode(mode);
    const items: MatchItem[] = [];
    for (const g of gold) {
      const m = await engine.explainIngredientMatch(g.ingredient);
      const ref = reference.get(g.ingredient)!;
      const rx = accepts(g);
      const noFood = !rx;
      const rightFood = mode === "legacy" ? null : noFood ? m.description == null : m.description != null && rx!.test(m.description);
      const rightGroup = noFood ? m.group == null : m.group != null && ref.groups.has(m.group);
      const calories = m.nutrition.calories ?? null;
      const caloriesOk =
        noFood ? m.group == null
        : ref.calories != null && calories != null && m.group != null
          ? Math.abs(calories - ref.calories) <= CALORIE_TOLERANCE * Math.max(ref.calories, 20)
          : false;
      items.push({ ingredient: g.ingredient, group: m.group, description: m.description, fdcId: m.fdcId, method: m.method, rightFood, rightGroup, caloriesOk, calories, referenceCalories: ref.calories });
    }
    perMode[mode] = items;
    const share = (k: "rightGroup" | "caloriesOk") => items.filter((i) => i[k]).length / items.length;
    summary[mode] = {
      rightFood: mode === "legacy" ? null : items.filter((i) => i.rightFood).length / items.length,
      rightGroup: share("rightGroup"),
      caloriesOk: share("caloriesOk"),
      matched: items.filter((i) => i.group != null).length / items.length,
    };
  }

  const pct = (x: number | null) => (x == null ? "  n/a" : `${(100 * x).toFixed(1).padStart(5)}%`);
  console.log(`\n── match eval (${gold.length} ingredients) ─────────────`);
  console.log("matcher        right food  right group  calories ok  matched");
  for (const mode of MODES) {
    const s = summary[mode];
    console.log(`${mode.padEnd(14)} ${pct(s.rightFood).padStart(10)}  ${pct(s.rightGroup).padStart(11)}  ${pct(s.caloriesOk).padStart(11)}  ${pct(s.matched).padStart(7)}`);
  }
  for (const mode of MODES) {
    const wrong = perMode[mode].filter((i) => (mode === "legacy" ? !i.rightGroup : !i.rightFood));
    console.log(`\nWrong under ${mode} (${wrong.length}):`);
    for (const w of wrong) console.log(`  ${w.ingredient} → ${w.description ?? w.group ?? "NONE"}${mode === "legacy" && w.group ? ` [group ${w.group}]` : ""}`);
  }

  if (save) {
    const dir = path.join(ROOT, "eval/results");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-match.json`);
    fs.writeFileSync(file, JSON.stringify({ ranAt: new Date().toISOString(), calorieTolerance: CALORIE_TOLERANCE, summary, perMode }, null, 2));
    console.log(`\nSaved ${path.relative(ROOT, file)}`);
  }
  await pool!.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
