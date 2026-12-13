import { describe, expect, it } from "vitest";
import { buildFoodIndex, type FoodRecord } from "../matching/match";
import { dominantKeyNutrient, generateCandidates, shapeSimilarity, stateOf, waterier } from "./candidates";
import { displayName } from "./display-name";
import { familiesCompatible, familyOf } from "./families";
import { healthierVerdict } from "./healthier";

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
