import { describe, expect, it } from "vitest";
import { isBrandName, isGenericFood, pickNutrients } from "./usda-foods";

describe("isBrandName (SR Legacy writes brands in capitals)", () => {
  it.each([
    "KFC, Fried Chicken, Original Recipe", "HORMEL ALWAYS TENDER, Pork Loin", "CRACKER BARREL, steak fries",
    "DENNY'S, french fries", "SILK Plain, soymilk", "Margarine-like spread, BENECOL Light Spread", "Cereals, QUAKER, oatmeal",
  ])(
    "%s is a brand",
    (d) => expect(isBrandName(d)).toBe(true),
  );
  it.each([
    "Honey", "Honey roll sausage, beef", "Oil, olive, salad or cooking", "Milk, whole, 3.25% milkfat",
    "Oats (Includes foods for USDA's Food Distribution Program)", "Chicken, broiler, rotisserie, BBQ, skin",
    "Candies, chocolate, dark, NFS (45-59% cacao solids 90%)",
  ])(
    "%s is not",
    (d) => expect(isBrandName(d)).toBe(false),
  );
});

describe("isGenericFood", () => {
  it("keeps everyday foods", () => expect(isGenericFood("Honey", "Sweets")).toBe(true));
  it("drops restaurant, fast food, meals and baby food", () => {
    expect(isGenericFood("Pulled pork in barbecue sauce", "Meals, Entrees, and Side Dishes")).toBe(false);
    expect(isGenericFood("Fast foods, hotdog, plain", "Fast Foods")).toBe(false);
    expect(isGenericFood("Babyfood, cereal, rice", "Baby Foods")).toBe(false);
  });
  it("drops brands in any category", () => expect(isGenericFood("MORI-NU, Tofu, silken, firm", "Legume and Legume Products")).toBe(false));
});

describe("pickNutrients", () => {
  it("uses the first id USDA reports, in order of preference", () => {
    const sr = new Map([["1008", 304], ["2000", 82.1], ["1003", 0.3]]);
    expect(pickNutrients(sr)).toEqual({
      calories: 304, protein: 0.3, carbs: null, fat: null, sugar: 82.1, sodium: null, fiber: null, saturatedFat: null,
    });
    const foundation = new Map([["2047", 61], ["2048", 60], ["1063", 4.8]]);
    expect(pickNutrients(foundation)).toMatchObject({ calories: 61, sugar: 4.8 });
  });
  it("leaves a missing nutrient as null, never 0", () => {
    expect(pickNutrients(new Map()).calories).toBeNull();
  });
});
