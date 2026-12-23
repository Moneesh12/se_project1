import { describe, expect, it } from "vitest";
import { loadFoodIndex, loadFoods, loadReviewedMatches, REVIEWED_MATCHES } from "./load";

describe("bundled USDA foods", () => {
  it("has every food once", () => {
    const foods = loadFoods();
    expect(foods).toHaveLength(8262);
    expect(new Set(foods.map((f) => f.fdcId)).size).toBe(8262);
  });
  it("puts each nutrient in its own field (USDA's olive oil, per 100 g)", () => {
    const olive = loadFoods().find((f) => f.description === "Oil, olive, salad or cooking");
    expect(olive).toMatchObject({ calories: 884, fat: 100, saturatedFat: 13.808, sugar: 0, sodium: 2, fiber: 0, generic: true });
  });
  it("still contains the food behind every reviewed match", () => {
    expect(loadReviewedMatches(loadFoodIndex()).size).toBe(REVIEWED_MATCHES.length);
  });
});
