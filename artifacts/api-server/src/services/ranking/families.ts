/**
 * Which foods can stand in for which, from USDA's own food groups instead of
 * keyword lists over names.
 *
 * Every USDA food has a food category ("Dairy and Egg Products", "Fats and Oils", …).
 * Each category maps to a kitchen family. Where one category mixes foods that cooks
 * use differently, the food's FIRST WORD in USDA's description refines it: eggs cook
 * unlike milk, oil unlike margarine, honey unlike pudding, flour unlike pasta. USDA
 * also files a few foods where a cook wouldn't look: soy sauce under legumes, almond
 * milk under beverages, coconut milk under nuts.
 *
 * A candidate must be in the original's family or a bridged one. Bridges are the
 * swaps cooks actually make across families (butter ↔ yogurt, ground beef → lentils,
 * salt → lemon juice). See docs/decisions/0004-ranking-from-usda-groups.md.
 */
import type { FoodRecord } from "../matching/match";

export type Family =
  | "meat" | "seafood" | "plant protein" | "egg"
  | "dairy" | "spread fat" | "oil"
  | "sweetener" | "sweet spread" | "dessert" | "drink"
  | "flour" | "grain" | "bread" | "snack"
  | "seasoning" | "produce" | "nut";

const CATEGORY_FAMILY: Record<string, Family> = {
  "Beef Products": "meat",
  "Pork Products": "meat",
  "Poultry Products": "meat",
  "Sausages and Luncheon Meats": "meat",
  "Lamb, Veal, and Game Products": "meat",
  "Finfish and Shellfish Products": "seafood",
  "Legumes and Legume Products": "plant protein",
  "Dairy and Egg Products": "dairy",
  "Fats and Oils": "spread fat",
  Sweets: "dessert",
  Beverages: "drink",
  "Cereal Grains and Pasta": "grain",
  "Breakfast Cereals": "grain",
  "Baked Products": "bread",
  Snacks: "snack",
  "Spices and Herbs": "seasoning",
  "Soups, Sauces, and Gravies": "seasoning",
  "Vegetables and Vegetable Products": "produce",
  "Fruits and Fruit Juices": "produce",
  "Nut and Seed Products": "nut",
};

/** Refinements by the first word(s) of the USDA description, checked in order. */
const HEAD_FAMILY: [RegExp, Family][] = [
  [/^eggs?$|^egg substitute/, "egg"],
  [/^(butter|butter oil|ghee)$/, "spread fat"],
  [/^(oil|vegetable oil|fat|animal fat|lard|shortening)\b/, "oil"],
  [/^soymilk|^milk substitutes/, "dairy"],
  [/^soy sauce|^catsup|^ketchup|^miso|^vinegar|^salt\b/, "seasoning"],
  [/^peanut butter|^peanuts?$/, "nut"],
  [/^(sugars?|syrups?|honey|molasses|sweeteners?|fruit syrup)$/, "sweetener"],
  [/^(jams|jellies|jams and preserves|marmalade|fruit butters)$/, "sweet spread"],
  [/flour|meal$|starch|^arrowroot|^tapioca|^semolina|^farina/, "flour"],
];

/** Families whose foods are also fair swaps for each other. Symmetric. */
const BRIDGES: [Family, Family][] = [
  ["dairy", "spread fat"],     // butter ↔ Greek yogurt, sour cream ↔ yogurt
  ["oil", "spread fat"],       // shortening → light butter
  ["meat", "plant protein"],   // ground beef → lentils, tofu
  ["seafood", "plant protein"],
  ["egg", "plant protein"],    // eggs → tofu
  ["nut", "plant protein"],    // peanut butter (a legume) ↔ almond butter
  ["bread", "snack"],          // crackers ↔ rice cakes, croutons ↔ popcorn
  ["seasoning", "produce"],    // salt → lemon juice, garlic
];

/** Rare foods most cooks can't buy. Never offered as a substitute. */
export const UNUSUAL_HEADS = new Set([
  "game meat", "turtle", "frog legs", "jellyfish", "emu", "ostrich", "dove", "squab", "ruffed grouse",
  "canada goose", "guinea hen", "pheasant", "quail", "pate de foie gras", "fish oil", "whale", "seal",
  "walrus", "nutritional supplement for people with diabetes", "protein supplement", "rennin", "pectin",
]);

/**
 * Not foods a cook swaps in: processing ingredients (baking soda, crude bran, giblets,
 * lecithin, industrial fats), supplement mixes, and milks no shop sells for cooking
 * (human milk, "producer" milk straight from the farm).
 */
export const NOT_A_SUBSTITUTE =
  /^leavening agents|\bcrude\b|giblets|^yeast|^gelatin|^gums?\b|^rennin|^pectin|^milk, (human|producer|sheep|indian buffalo)|lecithin|\bindustrial\b|incaparina/i;

/**
 * True when a USDA group names one kind of food (rice, bread, milk), so its members are
 * healthier kinds of the same food. False when the first word is a shelf heading
 * ("Sauce, teriyaki", "Soup, tomato", "Snacks, …") or, for meat and fish, the animal
 * ("Beef, chuck" vs "Beef, ground"): there the group says little about the food.
 */
const SHELF_GROUPS = new Set([
  "sauce", "soup", "gravy", "salad dressing", "beverages", "snacks", "candies", "spices", "sweeteners",
  "cereals", "cereals ready-to-eat", "nuts", "seeds", "fast foods", "restaurant", "dessert", "frozen novelties",
]);
export function groupIsOneKind(groupName: string, family: Family | null): boolean {
  if (family === "meat" || family === "seafood") return false;
  return !SHELF_GROUPS.has(groupName.toLowerCase());
}

export function headOf(description: string): string {
  return description.replace(/\([^)]*\)/g, " ").split(",")[0].replace(/\s+/g, " ").trim().toLowerCase();
}

export function familyOf(food: Pick<FoodRecord, "description"> & { foodCategory?: string | null }): Family | null {
  const head = headOf(food.description);
  const text = food.description.toLowerCase();
  // Plant milks are milks wherever USDA files them.
  if (/\b(almond|oat|rice|soy|cashew|coconut) milk\b/.test(text) && !/^(candies|cereals|cookies)/.test(head)) return "dairy";
  for (const [pattern, family] of HEAD_FAMILY) if (pattern.test(head)) return family;
  return food.foodCategory ? CATEGORY_FAMILY[food.foodCategory] ?? null : null;
}

export function familiesCompatible(a: Family, b: Family): boolean {
  if (a === b) return true;
  return BRIDGES.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}

/** Words used in explanations ("compared to butter as a spread fat"). */
export function roleOf(family: Family | null): string {
  return family ?? "other";
}
