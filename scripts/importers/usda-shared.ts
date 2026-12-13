/**
 * Helpers shared by the USDA importers (nutrition in usda.ts, portion weights in
 * usda-portions.ts). Both must group USDA foods under the same ingredient name,
 * otherwise a recipe's grams and its nutrition would come from different foods.
 */
import fs from "fs";
import path from "path";
import csv from "csv-parser";

const repoRoot = fs.existsSync(path.join(process.cwd(), "foundations_food"))
  ? process.cwd()
  : path.resolve(process.cwd(), "../../");

// The CSV folders are large and gitignored. USDA_SR_DIR / USDA_FOUNDATION_DIR point at
// them when they live somewhere other than the repo root.
export const FOUNDATION_BASE =
  process.env.USDA_FOUNDATION_DIR ??
  path.join(
    repoRoot,
    "foundations_food/FoodData_Central_foundation_food_csv_2026-04-30/FoodData_Central_foundation_food_csv_2026-04-30",
  );
export const SR_BASE =
  process.env.USDA_SR_DIR ??
  path.join(
    repoRoot,
    "sr_legacy/FoodData_Central_sr_legacy_food_csv_2018-04/FoodData_Central_sr_legacy_food_csv_2018-04",
  );

export function parseCsv(filePath: string, onRow: (row: Record<string, string>) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    fs.createReadStream(filePath)
      .pipe(csv())
      .on("data", onRow)
      .on("end", resolve)
      .on("error", reject);
  });
}

export function sanitize(input: string): string {
  return (input || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function stripPlural(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.endsWith("ves")) return `${word.slice(0, -3)}f`;
  if (word.endsWith("s") && !word.endsWith("ss") && !word.endsWith("us")) return word.slice(0, -1);
  return word;
}

/** The ingredient name a USDA food is stored under (e.g. "Sugars, brown" → "sugar"). */
export function deriveCanonicalName(description: string): string {
  const clean = sanitize(description).replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  if (clean.includes("stevia")) return "stevia";

  const segments = clean.split(",").map((s) => s.trim()).filter(Boolean);
  const first = stripPlural(segments[0] || clean);
  const second = segments[1] ? sanitize(segments[1]) : "";

  if ((first === "beverage" || first === "beverages") && second) {
    return stripPlural(second.replace(/^and /, "").trim());
  }

  if ((first === "sugar" || first === "sweetener") && second.includes("stevia")) {
    return "stevia";
  }

  if (first === "sugar" && second.includes("granulated")) {
    return "sugar";
  }

  if (first === "yogurt" && second.includes("greek")) {
    return "greek yogurt";
  }

  return first;
}

/** The app's coarse category for a USDA food category ("Dairy and Egg Products" → "dairy"). */
export function categoryFromText(categoryText: string): string {
  const t = sanitize(categoryText);
  if (!t) return "pantry";
  if (t.includes("dairy")) return "dairy";
  if (t.includes("beverages")) return "beverage";
  if (t.includes("fats") || t.includes("oils")) return "fat";
  if (t.includes("baked")) return "baking";
  if (t.includes("spices") || t.includes("herbs")) return "seasoning";
  if (t.includes("vegetables")) return "produce";
  if (t.includes("fruits")) return "produce";
  if (t.includes("legumes") || t.includes("beans")) return "protein";
  return "pantry";
}
