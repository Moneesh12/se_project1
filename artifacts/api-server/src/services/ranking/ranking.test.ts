import { describe, expect, it } from "vitest";
import { buildFoodIndex, type FoodRecord } from "../matching/match";
import { dominantKeyNutrient, generateCandidates, shapeSimilarity, stateOf, waterier } from "./candidates";
import { displayName } from "./display-name";
import { familiesCompatible, familyOf, groupIsOneKind } from "./families";
import { gateFacts, gateReason, healthierVerdict } from "./healthier";

describe("displayName", () => {
  it.each([
    ["Milk, nonfat, fluid, with added vitamin A and vitamin D (fat free or skim)", "nonfat milk"],
    ["Cheese, cheddar, reduced fat", "reduced fat cheddar cheese"],
    ["Beef, ground, 95% lean meat / 5% fat, raw", "ground beef (95% lean meat / 5% fat)"],
    ["Egg, white, raw, fresh", "egg white"],
    ["Snacks, potato chips, plain, salted", "salted potato chips"],
    ["Soy sauce made from soy and wheat (shoyu), low sodium", "low sodium soy sauce"],
    ["Butter, light, stick, without salt", "light butter"],
    ["Beverages, carbonated, low calorie, cola or pepper-type, with aspartame, without caffeine", "low calorie cola or pepper-type"],
    ["Sweetener, herbal extract powder from Stevia leaf", "stevia leaf"],
    ["Oil, olive, salad or cooking", "olive oil"],
    ["Honey", "honey"],
  ])("%s → %s", (description, name) => expect(displayName(description)).toBe(name));
});

describe("healthierVerdict (FDA 25% rule)", () => {
  it("needs one nutrient 25% lower and none meaningfully higher", () => {
    expect(healthierVerdict({ calories: 61, fat: 3.3, sugar: 5, sodium: 43 }, { calories: 34, fat: 0.1, sugar: 5, sodium: 42 })).toMatchObject({
      healthier: true,
      reduced: ["fat"], // -27 kcal is under the 40 kcal "meaningful" floor
    });
  });
  it("fails when another nutrient rises meaningfully (light mayonnaise has more sodium)", () => {
    const v = healthierVerdict({ calories: 680, fat: 75, sugar: 0.6, sodium: 635 }, { calories: 238, fat: 22, sugar: 6, sodium: 827 });
    expect(v.healthier).toBe(false);
    expect(v.worse).toEqual(expect.arrayContaining(["sugar", "sodium"]));
  });
  it("ignores tiny changes and unmeasured nutrients", () => {
    expect(healthierVerdict({ sugar: 0.2 }, { sugar: 0.1 }).healthier).toBe(false);
    expect(healthierVerdict({ calories: 400, sugar: null }, { calories: 200, sugar: 30 }).healthier).toBe(true);
  });
});

describe("families from USDA categories", () => {
  const f = (description: string, foodCategory: string) => familyOf({ description, foodCategory });
  it("refines mixed categories by the first word", () => {
    expect(f("Egg, whole, raw, fresh", "Dairy and Egg Products")).toBe("egg");
    expect(f("Milk, whole, 3.25% milkfat", "Dairy and Egg Products")).toBe("dairy");
    expect(f("Butter, salted", "Dairy and Egg Products")).toBe("spread fat");
    expect(f("Oil, olive, salad or cooking", "Fats and Oils")).toBe("oil");
    expect(f("Honey", "Sweets")).toBe("sweetener");
    expect(f("Puddings, chocolate", "Sweets")).toBe("dessert");
    expect(f("Soy sauce made from soy and wheat (shoyu)", "Legumes and Legume Products")).toBe("seasoning");
    expect(f("Beverages, almond milk, unsweetened, shelf stable", "Beverages")).toBe("dairy");
    expect(f("Butterbur, (fuki), raw", "Vegetables and Vegetable Products")).toBe("produce");
  });
  it("bridges only swaps cooks make", () => {
    expect(familiesCompatible("spread fat", "dairy")).toBe(true); // butter → Greek yogurt
    expect(familiesCompatible("meat", "plant protein")).toBe(true); // ground beef → lentils
    expect(familiesCompatible("oil", "dairy")).toBe(false); // olive oil ↛ heavy cream
    expect(familiesCompatible("meat", "seafood")).toBe(false); // deli ham ↛ shrimp
  });
});

describe("candidate rules", () => {
  it("compares cooking state, so dry pasta is never 'beaten' by watery cooked pasta", () => {
    expect(stateOf("Pasta, dry, enriched")).toBe("dry");
    expect(stateOf("Pasta, cooked, enriched, without added salt")).toBe("cooked");
    expect(waterier("Pasta, cooked, enriched", "Pasta, dry, enriched")).toBe(true);
    expect(waterier("Syrups, maple", "Sugars, granulated")).toBe(true);
    expect(waterier("Sweetener, herbal extract powder from Stevia leaf", "Honey")).toBe(false);
  });
  it("finds what a food is mostly made of", () => {
    expect(dominantKeyNutrient({ calories: 717, fat: 81, protein: 1, carbs: 0, sugar: 0 })).toBe("fat");
    expect(dominantKeyNutrient({ calories: 387, fat: 0, protein: 0, carbs: 100, sugar: 100 })).toBe("sugar");
    expect(dominantKeyNutrient({ calories: 364, fat: 1, protein: 10, carbs: 76, sugar: 0.3 })).toBeNull();
  });
  it("compares where the energy comes from, not water content", () => {
    const fat = (fdcId: number, f: number): FoodRecord => food(fdcId, "x", "x", "Fats and Oils", { calories: 9 * f, fat: f });
    expect(shapeSimilarity(fat(1, 81), fat(2, 100))).toBeCloseTo(1);
  });
});

// Real USDA descriptions and per-100 g values (SR Legacy).
function food(fdcId: number, description: string, groupName: string, foodCategory: string, n: Partial<FoodRecord>): FoodRecord {
  return {
    fdcId, description, groupName, foodCategory, generic: true, dataType: "sr_legacy", category: "x",
    calories: 0, protein: 0, carbs: 0, fat: 0, sugar: 0, sodium: 0, ...n,
  };
}
const MILK = food(171265, "Milk, whole, 3.25% milkfat, with added vitamin D", "milk", "Dairy and Egg Products", { calories: 61, protein: 3.15, carbs: 4.8, fat: 3.25, sugar: 5.05, sodium: 43 });
const FOODS = [
  MILK,
  food(171269, "Milk, nonfat, fluid, with added vitamin A and vitamin D (fat free or skim)", "milk", "Dairy and Egg Products", { calories: 34, protein: 3.37, carbs: 4.96, fat: 0.08, sugar: 5.09, sodium: 42 }),
  food(171270, "Milk, chocolate, fluid, commercial, whole", "milk", "Dairy and Egg Products", { calories: 83, protein: 3.17, carbs: 10.3, fat: 3.39, sugar: 9.54, sodium: 60 }),
  food(170882, "Milk, dry, nonfat, regular", "milk", "Dairy and Egg Products", { calories: 362, protein: 36, carbs: 52, fat: 0.77, sugar: 52, sodium: 535 }),
  food(171411, "Oil, soybean, salad or cooking", "oil", "Fats and Oils", { calories: 884, fat: 100 }),
  food(167575, "Ice creams, vanilla", "ice cream", "Sweets", { calories: 207, protein: 3.5, carbs: 23.6, fat: 11, sugar: 21.2, sodium: 80 }),
];
const INDEX = buildFoodIndex(FOODS);

describe("generateCandidates", () => {
  const names = generateCandidates({ original: MILK, queryText: "whole milk", index: INDEX }).map((c) => [c.name, c.source]);
  it("offers the lighter version of the same food", () => {
    expect(names).toContainEqual(["nonfat milk", "variant"]);
  });
  it("drops what isn't healthier, what changes cooking state and other families", () => {
    const flat = names.map(([n]) => n);
    expect(flat).not.toContain("chocolate milk"); // more sugar and calories
    expect(flat.some((n) => n.includes("dry"))).toBe(false); // dry milk: a different state
    expect(flat).not.toContain("soybean oil"); // oil isn't a milk swap
  });
});

describe("saturated fat and fiber (3a.7)", () => {
  // USDA SR Legacy per 100 g: lard 171401, olive oil 171413, white rice 168877, brown rice 169703.
  const LARD = { calories: 902, fat: 100, saturatedFat: 39.2, sugar: 0, sodium: 0, fiber: 0 };
  const OLIVE = { calories: 884, fat: 100, saturatedFat: 13.808, sugar: 0, sodium: 2, fiber: 0 };
  const WHITE_RICE = { calories: 365, fat: 0.66, saturatedFat: 0.18, sugar: 0.12, sodium: 5, fiber: 1.3 };
  const BROWN_RICE = { calories: 367, fat: 3.2, saturatedFat: 0.591, sugar: 0.85, sodium: 7, fiber: 3.6 };

  it("olive oil beats lard on saturated fat, though both are 100% fat", () => {
    expect(healthierVerdict(LARD, OLIVE)).toMatchObject({ healthier: true, reduced: ["saturatedFat"] });
  });
  it("brown rice beats white rice on fiber; its small saturated-fat rise stays 'low'", () => {
    expect(healthierVerdict(WHITE_RICE, BROWN_RICE)).toMatchObject({ healthier: true, reduced: ["fiber"], worse: [] });
  });
  it("white rice for brown rice loses fiber, so it is not healthier", () => {
    expect(healthierVerdict(BROWN_RICE, WHITE_RICE)).toMatchObject({ healthier: false, worse: ["fiber"] });
  });
  it("falls back to total fat when saturated fat is unknown", () => {
    expect(healthierVerdict({ fat: 30 }, { fat: 10, saturatedFat: 2 }).reduced).toEqual(["fat"]);
  });
  it("states the facts with USDA numbers", () => {
    const v = healthierVerdict(LARD, OLIVE);
    expect(gateFacts(LARD, OLIVE, v)).toEqual(["65% less saturated fat (13.8g vs 39.2g per 100g)"]);
    expect(gateFacts(WHITE_RICE, BROWN_RICE, healthierVerdict(WHITE_RICE, BROWN_RICE))).toEqual([
      "2.3g more fiber (3.6g vs 1.3g per 100g)",
    ]);
  });
  it("leads the reason with the nutrient that decided the swap", () => {
    expect(gateReason("olive oil", "lard", LARD, OLIVE, healthierVerdict(LARD, OLIVE))).toBe(
      "Olive oil has 65% less saturated fat than lard (13.8g vs 39.2g per 100g).",
    );
  });
  it("treats rice and bread groups as one kind of food, but not sauces or beef cuts", () => {
    expect(groupIsOneKind("rice", "grain")).toBe(true);
    expect(groupIsOneKind("sauce", "seasoning")).toBe(false);
    expect(groupIsOneKind("beef", "meat")).toBe(false);
  });
});
