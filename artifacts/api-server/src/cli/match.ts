/**
 * Show which USDA food an ingredient name matches, and the runners-up:
 *   pnpm --filter @workspace/api-server match honey "skim milk" "hot dog"
 *   pnpm --filter @workspace/api-server match --file names.txt
 * Read-only.
 */
import fs from "fs";
import { pool } from "@workspace/db";
import { loadFoodIndex, loadReviewedMatches } from "../services/matching/load";
import { matchFood, rankLexical } from "../services/matching/match";

const args = process.argv.slice(2);
const fileIdx = args.indexOf("--file");
const names = fileIdx >= 0
  ? fs.readFileSync(args[fileIdx + 1], "utf8").split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith("#"))
  : args.filter((a) => !a.startsWith("--"));
const top = Number(args[args.indexOf("--top") + 1]) || 3;

const index = await loadFoodIndex();
if (!index) {
  console.error("usda_foods is empty: run pnpm --filter @workspace/scripts usda-foods first.");
  process.exit(1);
}
const reviewed = loadReviewedMatches(index);
for (const name of names) {
  const m = matchFood(name, index, reviewed);
  const pick = m.food ? `fdc ${m.food.fdcId} '${m.food.description}'` : "NONE";
  console.log(`${name}  →  ${pick}  [${m.method}] ${m.reason}`);
  if (args.includes("--candidates")) {
    for (const s of rankLexical(name, index).slice(0, top)) {
      console.log(`      ${s.headOk ? " " : "x"} fdc ${s.food.fdcId} extra=${s.extra} '${s.food.description}'`);
    }
  }
}
await pool?.end();
