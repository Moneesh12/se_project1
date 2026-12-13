/**
 * Try the Phase 3a parser and gram converter on a recipe, against the database in .env:
 *   pnpm --filter @workspace/api-server grams "2 cups brown sugar, 1 large onion, 3 cloves garlic"
 *   pnpm --filter @workspace/api-server grams --file recipe.txt
 * Read-only: it only looks ingredients up.
 */
import fs from "fs";
import { pool } from "@workspace/db";
import { defaultLlm, LLM_PARSE_MODEL, parseRecipe, toGrams } from "../services/quantities";
import { resolveIngredientGroup } from "../services/substitution-engine";

async function main() {
  const args = process.argv.slice(2);
  const fileIdx = args.indexOf("--file");
  const text = fileIdx >= 0 ? fs.readFileSync(args[fileIdx + 1], "utf8") : args.filter((a) => !a.startsWith("--")).join(" ");
  if (!text.trim()) {
    console.error('Usage: grams "<recipe text>"  |  grams --file <path>');
    process.exit(2);
  }

  const parse = await parseRecipe(text, { llm: args.includes("--no-llm") ? null : defaultLlm(), model: LLM_PARSE_MODEL });
  console.log(`parser: ${parse.parser}${parse.fallback ? ` (fallback: ${parse.fallback}${parse.detail ? `, ${parse.detail}` : ""})` : ""}`);
  console.log(`servings: ${parse.recipe.servings ?? "not given"}\n`);

  for (const line of parse.recipe.ingredients) {
    const group = await resolveIngredientGroup(line.ingredient);
    const g = toGrams(line, group);
    const amount = [line.quantity, line.quantityMax ? `-${line.quantityMax}` : "", line.size, line.unit].filter(Boolean).join(" ");
    console.log(`${line.ingredient}  [${amount || "no amount"}]  group=${group ?? "none"}`);
    console.log(`  → ${g.grams === null ? "?" : `${g.grams} g`}  ${g.confidence}${g.source ? `  ${g.source}` : ""}`);
    for (const note of g.notes) console.log(`    note: ${note}`);
  }
  await pool?.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
