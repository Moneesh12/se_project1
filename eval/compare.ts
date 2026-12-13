/**
 * Compare two saved eval results item by item.  Run:
 *   pnpm eval:compare eval/results/<before>.json eval/results/<after>.json
 *
 * Prints every ingredient whose ranked list (names and scores) changed, then the
 * summary metrics side by side. Use it to prove a speed change didn't alter results.
 */
import fs from "node:fs";

interface Saved {
  label: string;
  summary: Record<string, unknown>;
  perItem: { ingredient: string; top: { name: string; score: number }[] }[];
}

const [beforePath, afterPath] = process.argv.slice(2);
if (!beforePath || !afterPath) {
  console.error("Usage: pnpm eval:compare <before.json> <after.json>");
  process.exit(1);
}
const before: Saved = JSON.parse(fs.readFileSync(beforePath, "utf8"));
const after: Saved = JSON.parse(fs.readFileSync(afterPath, "utf8"));

const show = (top: { name: string; score: number }[]) => top.map((t) => `${t.name} (${t.score})`).join(" | ") || "(none)";
const afterByName = new Map(after.perItem.map((item) => [item.ingredient, item]));
let changed = 0;
for (const item of before.perItem) {
  const other = afterByName.get(item.ingredient);
  if (!other) {
    console.log(`MISSING in after: ${item.ingredient}`);
    changed++;
    continue;
  }
  if (show(item.top) !== show(other.top)) {
    changed++;
    console.log(`CHANGED ${item.ingredient}\n  before: ${show(item.top)}\n  after:  ${show(other.top)}`);
  }
}
console.log(`\n${changed} of ${before.perItem.length} ingredients changed.\n`);

const keys = ["hitAt3", "mrr", "ndcgAt5", "badSwapRate", "nutritionWinRate", "coverage", "llmFallbackRate"];
for (const key of keys) {
  const fmt = (v: unknown) => (typeof v === "number" ? v.toFixed(4) : String(v));
  console.log(`${key.padEnd(18)} ${fmt(before.summary[key]).padStart(8)}  →  ${fmt(after.summary[key])}`);
}
process.exit(changed === 0 ? 0 : 2);
