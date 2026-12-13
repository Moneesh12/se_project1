/**
 * Builds artifacts/api-server/src/data/usda-portions.json from USDA FoodData Central
 * SR Legacy (public domain, CC0). For every food it keeps the household measures USDA
 * weighed ("1 cup packed = 220 g", "1 clove = 3 g") as grams per ONE unit.
 *
 * Foods are grouped under the same ingredient name the nutrition importer (usda.ts)
 * uses, so a recipe line's grams and its nutrition come from the same USDA group.
 *
 * Run (the CSVs are gitignored; point at them with USDA_SR_DIR if needed):
 *   pnpm --filter @workspace/scripts usda-portions
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { SR_BASE, parseCsv, sanitize, deriveCanonicalName } from "./usda-shared";

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, "../../artifacts/api-server/src/data/usda-portions.json");

/** Units we keep, keyed by the word USDA writes first in its measure text. */
const VOLUME_WORDS: Record<string, string> = {
  cup: "cup", cups: "cup",
  tbsp: "tbsp", tablespoon: "tbsp", tablespoons: "tbsp",
  tsp: "tsp", teaspoon: "tsp", teaspoons: "tsp",
  quart: "quart", quarts: "quart", pint: "pint", pints: "pint",
  liter: "liter", liters: "liter",
};
const SIZE_WORDS = ["extra large", "jumbo", "large", "medium", "small"] as const;
const COUNT_WORDS: Record<string, string> = {
  clove: "clove", cloves: "clove", slice: "slice", slices: "slice",
  piece: "piece", pieces: "piece", whole: "piece", fruit: "piece", item: "piece", unit: "piece",
  stalk: "stalk", stalks: "stalk", sprig: "sprig", sprigs: "sprig", leaf: "leaf", leaves: "leaf",
  head: "head", stick: "stick", sticks: "stick", ear: "ear", bunch: "bunch",
  can: "can", egg: "piece", pod: "piece", pepper: "piece", potato: "piece", onion: "piece",
};

export interface UsdaPortion {
  unit: string;
  size?: string;
  /** USDA's extra words for this measure, e.g. "packed", "chopped". */
  qualifier?: string;
  grams: number;
  seq: number;
}

/** "cup packed" → cup/packed; "medium (2-1/2" dia)" → piece/medium; "fl oz" → fl_oz. */
export function parseUsdaMeasure(modifier: string): Omit<UsdaPortion, "grams" | "seq"> | null {
  const text = sanitize(modifier).replace(/\s+/g, " ").trim();
  if (!text) return null;
  if (text.startsWith("fl oz")) return withQualifier("fl_oz", text.slice(5));
  if (text.startsWith("cubic inch")) return withQualifier("cubic_inch", text.slice(10));
  for (const size of SIZE_WORDS) {
    if (text === size || text.startsWith(`${size} `) || text.startsWith(`${size},`) || text.startsWith(`${size}(`)) {
      // "large", "medium (2-1/2" dia)": a whole item of that size. "slice, large" is a slice (below).
      return { unit: "piece", size, ...qualifierOf(text.slice(size.length)) };
    }
  }
  const first = text.split(/[ ,(]/)[0];
  if (VOLUME_WORDS[first]) return withQualifier(VOLUME_WORDS[first], text.slice(first.length));
  if (COUNT_WORDS[first]) return withQualifier(COUNT_WORDS[first], text.slice(first.length));
  // oz, lb, "serving", "nlea serving", package sizes...: either already a weight or too vague.
  return null;
}

function withQualifier(unit: string, rest: string) {
  return { unit, ...qualifierOf(rest) };
}
function qualifierOf(rest: string): { qualifier?: string } {
  const q = rest.replace(/^[\s,]+/, "").trim();
  return q ? { qualifier: q } : {};
}

interface FoodOut {
  fdcId: number;
  description: string;
  portions: UsdaPortion[];
}

async function run() {
  const foods = new Map<string, { description: string; group: string }>();
  await parseCsv(path.join(SR_BASE, "food.csv"), (row) => {
    if (row.data_type !== "sr_legacy_food") return;
    const group = deriveCanonicalName(row.description);
    if (group) foods.set(row.fdc_id, { description: sanitize(row.description), group });
  });

  const portionsByFood = new Map<string, UsdaPortion[]>();
  let rows = 0;
  let kept = 0;
  await parseCsv(path.join(SR_BASE, "food_portion.csv"), (row) => {
    rows += 1;
    if (!foods.has(row.fdc_id)) return;
    const measure = parseUsdaMeasure(row.modifier);
    const grams = Number.parseFloat(row.gram_weight);
    const amount = Number.parseFloat(row.amount) || 1;
    if (!measure || !Number.isFinite(grams) || grams <= 0) return;
    const list = portionsByFood.get(row.fdc_id) ?? [];
    // USDA rows can weigh several units at once ("3 cloves = 9 g"); store one unit.
    list.push({ ...measure, grams: round(grams / amount), seq: Number.parseInt(row.seq_num, 10) || list.length + 1 });
    portionsByFood.set(row.fdc_id, list);
    kept += 1;
  });

  const groups: Record<string, FoodOut[]> = {};
  for (const [fdcId, list] of portionsByFood) {
    const food = foods.get(fdcId)!;
    (groups[food.group] ??= []).push({
      fdcId: Number(fdcId),
      description: food.description,
      portions: list.sort((a, b) => a.seq - b.seq),
    });
  }
  const sortedGroups: Record<string, FoodOut[]> = {};
  for (const key of Object.keys(groups).sort()) {
    sortedGroups[key] = groups[key].sort((a, b) => a.fdcId - b.fdcId);
  }

  const out = {
    source: "USDA FoodData Central, SR Legacy (April 2018 release), food_portion.csv",
    licence: "Public domain (CC0 1.0). See docs/DATA.md.",
    generatedBy: "scripts/importers/usda-portions.ts",
    groups: sortedGroups,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, `${JSON.stringify(out)}\n`);
  const foodCount = Object.values(sortedGroups).reduce((n, g) => n + g.length, 0);
  console.log(
    `Read ${rows} portion rows; kept ${kept} household measures for ${foodCount} foods in ${Object.keys(sortedGroups).length} groups.`,
  );
  console.log(`Wrote ${path.relative(process.cwd(), OUT)} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

// Only run when executed directly, so tests can import parseUsdaMeasure.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch((err) => {
    console.error("USDA portion import failed:", err);
    process.exit(1);
  });
}
