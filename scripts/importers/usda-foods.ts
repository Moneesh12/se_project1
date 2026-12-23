/**
 * Writes every USDA food, with its own nutrition per 100 g, from FoodData Central
 * Foundation Foods and SR Legacy (both public domain, CC0), to two places:
 *   1. artifacts/api-server/src/data/usda-foods.json, which ships inside the API. This is
 *      what the app uses, so every environment has the same foods with no database step.
 *   2. the usda_foods table, for exploring the data with SQL (skipped by --file-only).
 *
 * The older importer (usda.ts) averages every food that shares a first word, so "oil"
 * mixes olive oil with seal oil and "milk" mixes fluid milk with dry milk. Matching an
 * ingredient to ONE food here fixes that (see docs/decisions/0003-ingredient-matching.md).
 *
 * Additive and safe to re-run: creates the table if it is missing and upserts by fdc_id.
 * It never deletes rows or touches other tables.
 *
 *   pnpm --filter @workspace/scripts usda-foods [--file-only]
 */
import { writeFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { FOUNDATION_BASE, SR_BASE, parseCsv, deriveCanonicalName, categoryFromText } from "./usda-shared";

/**
 * USDA categories that are not ingredients someone cooks with: chain-restaurant dishes,
 * ready meals, baby food, and USDA's own lab samples.
 */
export const EXCLUDED_CATEGORIES = new Set([
  "Fast Foods",
  "Restaurant Foods",
  "Meals, Entrees, and Side Dishes",
  "Baby Foods",
  "American Indian/Alaska Native Foods",
  "Branded Food Products Database",
  "Quality Control Materials",
]);

/** Capitalised words that are USDA's own wording, not a brand. */
const USDA_ACRONYMS = new Set(["USDA", "USDA'S", "USDA'", "NFS", "NFSMI", "BBQ"]);

/**
 * SR Legacy writes brand names in capitals, anywhere in the description:
 * "KFC, Fried Chicken", "SILK Plain, soymilk", "Margarine-like spread, BENECOL Light".
 */
export function isBrandName(description: string): boolean {
  const caps: string[] = description.match(/\b[A-Z][A-Z'&.-]*[A-Z']/g) ?? [];
  return caps.some((w) => w.replace(/[^A-Z]/g, "").length >= 3 && !USDA_ACRONYMS.has(w));
}

export function isGenericFood(description: string, foodCategory: string): boolean {
  return !EXCLUDED_CATEGORIES.has(foodCategory) && !isBrandName(description);
}

/**
 * USDA nutrient ids, best first. Foundation Foods often report energy only by the
 * Atwater factors (2047/2048) and sugar as 1063; SR Legacy uses 1008 and 2000. All of
 * them are USDA's own measured or calculated values, never ours.
 */
export const NUTRIENT_IDS = {
  calories: ["1008", "2047", "2048"],
  protein: ["1003"],
  carbs: ["1005"],
  fat: ["1004"],
  sugar: ["2000", "1063"],
  sodium: ["1093"],
  fiber: ["1079"],
  saturatedFat: ["1258"],
} as const;
export type NutrientKey = keyof typeof NUTRIENT_IDS;
const WANTED_IDS = new Set<string>(Object.values(NUTRIENT_IDS).flat());

export function pickNutrients(values: Map<string, number>): Record<NutrientKey, number | null> {
  const out = {} as Record<NutrientKey, number | null>;
  for (const key of Object.keys(NUTRIENT_IDS) as NutrientKey[]) {
    const id = NUTRIENT_IDS[key].find((nid) => values.has(nid));
    out[key] = id ? values.get(id)! : null;
  }
  return out;
}

/** Keeps the description's case (it carries the brand signal) but drops odd characters. */
function cleanDescription(text: string): string {
  return (text || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface FoodRow {
  fdcId: number;
  dataType: "foundation" | "sr_legacy";
  description: string;
  foodCategory: string;
  category: string;
  groupName: string;
  generic: boolean;
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  sugar: number | null;
  sodium: number | null;
  fiber: number | null;
  saturatedFat: number | null;
}

async function readSet(base: string, dataType: "foundation" | "sr_legacy"): Promise<FoodRow[]> {
  const categories = new Map<string, string>();
  await parseCsv(path.join(base, "food_category.csv"), (row) => {
    if (row.id) categories.set(row.id, row.description);
  });

  const usdaType = dataType === "foundation" ? "foundation_food" : "sr_legacy_food";
  const foods = new Map<string, { description: string; foodCategory: string }>();
  await parseCsv(path.join(base, "food.csv"), (row) => {
    if (row.data_type !== usdaType || !row.fdc_id) return;
    foods.set(row.fdc_id, {
      description: cleanDescription(row.description),
      foodCategory: categories.get(row.food_category_id) ?? "",
    });
  });

  const values = new Map<string, Map<string, number>>();
  await parseCsv(path.join(base, "food_nutrient.csv"), (row) => {
    if (!foods.has(row.fdc_id) || !WANTED_IDS.has(row.nutrient_id)) return;
    const amount = Number.parseFloat(row.amount);
    if (!Number.isFinite(amount)) return;
    let m = values.get(row.fdc_id);
    if (!m) values.set(row.fdc_id, (m = new Map()));
    m.set(row.nutrient_id, amount);
  });

  const rows: FoodRow[] = [];
  for (const [id, food] of foods) {
    const groupName = deriveCanonicalName(food.description);
    if (!groupName) continue;
    rows.push({
      fdcId: Number(id),
      dataType,
      description: food.description,
      foodCategory: food.foodCategory,
      category: categoryFromText(food.foodCategory),
      groupName,
      generic: isGenericFood(food.description, food.foodCategory),
      ...pickNutrients(values.get(id) ?? new Map()),
    });
  }
  return rows;
}

const CREATE_TABLE = `
CREATE TABLE IF NOT EXISTS usda_foods (
  fdc_id integer PRIMARY KEY,
  data_type text NOT NULL,
  description text NOT NULL,
  food_category text NOT NULL,
  category text NOT NULL,
  group_name text NOT NULL,
  generic boolean NOT NULL,
  calories real, protein real, carbs real, fat real, sugar real, sodium real,
  fiber real, saturated_fat real
);
-- Added in 3a.7; additive, so re-running the import upgrades an existing table in place.
ALTER TABLE usda_foods ADD COLUMN IF NOT EXISTS fiber real;
ALTER TABLE usda_foods ADD COLUMN IF NOT EXISTS saturated_fat real;
CREATE INDEX IF NOT EXISTS usda_foods_group_name_idx ON usda_foods (group_name);`;

const COLUMNS = [
  "fdc_id", "data_type", "description", "food_category", "category", "group_name", "generic",
  "calories", "protein", "carbs", "fat", "sugar", "sodium", "fiber", "saturated_fat",
] as const;

function rowValues(r: FoodRow): unknown[] {
  return [r.fdcId, r.dataType, r.description, r.foodCategory, r.category, r.groupName, r.generic,
    r.calories, r.protein, r.carbs, r.fat, r.sugar, r.sodium, r.fiber, r.saturatedFat];
}

const DATA_FILE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../artifacts/api-server/src/data/usda-foods.json",
);

/**
 * One array per food, in COLUMNS order, one food per line: a third of the size of
 * repeated keys, and a USDA update still gives a readable diff. Sorted by id so the same
 * CSVs always produce the same file.
 */
export function toDataFile(rows: FoodRow[]): string {
  const lines = [...rows].sort((a, b) => a.fdcId - b.fdcId).map((r) => JSON.stringify(rowValues(r)));
  return `{"source":"USDA FoodData Central: SR Legacy (2018-04) and Foundation Foods (2026-04-30), CC0","columns":${JSON.stringify(COLUMNS)},"rows":[\n${lines.join(",\n")}\n]}\n`;
}

async function run() {
  const rows = [...(await readSet(SR_BASE, "sr_legacy")), ...(await readSet(FOUNDATION_BASE, "foundation"))];
  const generic = rows.filter((r) => r.generic).length;
  console.log(`Read ${rows.length} USDA foods (${generic} generic, ${rows.length - generic} brand/restaurant/meal/baby).`);

  await writeFile(DATA_FILE, toDataFile(rows), "utf-8");
  console.log(`Wrote ${rows.length} foods to ${path.basename(DATA_FILE)}.`);
  if (process.argv.includes("--file-only")) return;

  const { pool } = await import("../../lib/db/src/index");
  if (!pool) throw new Error("DATABASE_URL is not set.");
  await pool.query(CREATE_TABLE);
  const update = COLUMNS.slice(1).map((c) => `${c} = excluded.${c}`).join(", ");
  for (let i = 0; i < rows.length; i += 500) {
    const batch = rows.slice(i, i + 500);
    const params: unknown[] = [];
    const tuples = batch.map((r) => {
      const first = params.length;
      params.push(...rowValues(r));
      return `(${COLUMNS.map((_, j) => `$${first + j + 1}`).join(", ")})`;
    });
    await pool.query(
      `INSERT INTO usda_foods (${COLUMNS.join(", ")}) VALUES ${tuples.join(", ")}
       ON CONFLICT (fdc_id) DO UPDATE SET ${update}`,
      params,
    );
  }
  console.log(`Upserted ${rows.length} rows into usda_foods.`);
  await pool.end();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch((err) => {
    console.error("usda-foods import failed:", err);
    process.exit(1);
  });
}
