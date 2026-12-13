import { describe, expect, it } from "vitest";
import { buildFoodIndex, findCategoryHeads, matchFood, matchKey, nameWords, representativeFood, type FoodRecord } from "./match";
import { loadReviewedMatches, REVIEWED_MATCHES } from "./load";

// Real USDA descriptions and fdc ids; nutrition left out (not needed to pick a food).
let id = 0;
const food = (fdcId: number, description: string, groupName: string, generic = true): FoodRecord => ({
  fdcId, description, groupName, generic, dataType: "sr_legacy", category: "pantry",
  calories: 1, protein: 1, carbs: 1, fat: 1, sugar: 1, sodium: ++id,
});
const FOODS = [
  food(169640, "Honey", "honey"),
  food(172943, "Honey roll sausage, beef", "honey roll sausage"),
  food(174852, "Beverages, carbonated, cola, regular", "cola"),
  food(170271, "Baking chocolate, unsweetened, liquid", "baking chocolate"),
  food(171265, "Milk, whole, 3.25% milkfat, with added vitamin D", "milk"),
  food(171269, "Milk, nonfat, fluid, with added vitamin A and vitamin D (fat free or skim)", "milk"),
  food(170882, "Milk, dry, whole, without added vitamin D", "milk"),
  food(171314, "Butter, Clarified butter (ghee)", "butter"),
  food(173410, "Butter, salted", "butter"),
  food(172184, "Pickle relish, hot dog", "pickle relish"),
  food(170845, "Cheese, mozzarella, whole milk", "cheese"),
  food(169051, "Cheese, mozzarella, nonfat", "cheese"),
  food(167722, "Tofu yogurt", "tofu yogurt"),
  food(171284, "Yogurt, plain, whole milk", "yogurt"),
  food(168754, "Candies, milk chocolate, with almonds", "candy"),
  food(174832, "Beverages, almond milk, unsweetened, shelf stable", "almond milk"),
  food(167669, "CRACKER BARREL, steak fries", "cracker barrel", false),
  food(171287, "Egg, whole, raw, fresh", "egg"),
  // More kinds, so "Cheese" and "Milk" are categories in this small index as in USDA's.
  ...["cheddar", "swiss", "feta", "parmesan"].map((k, i) => food(900 + i, `Cheese, ${k}`, "cheese")),
  ...["buttermilk", "goat", "sheep"].map((k, i) => food(910 + i, `Milk, ${k}`, "milk")),
  food(172190, "Egg custards, dry mix", "egg custard"),
];
const INDEX = buildFoodIndex(FOODS);
const NO_REVIEWED = new Map<string, number>();
const pick = (name: string, reviewed = NO_REVIEWED) => matchFood(name, INDEX, reviewed).food?.fdcId ?? null;

describe("matchFood: the plain food named after the ingredient", () => {
  it.each([
    ["honey", 169640],      // not "Honey roll sausage"
    ["cola", 174852],       // not "Baking chocolate"
    ["eggs", 171287],       // not "Egg custards, dry mix"
    ["milk", 171265],       // whole milk, not dry milk
    ["whole milk", 171265],
    ["skim milk", 171269],  // the bracketed "(fat free or skim)" counts
    ["ghee", 171314],       // bracketed synonym
    ["mozzarella", 170845], // "Cheese, mozzarella" names it; nonfat is a variant
    ["yogurt", 171284],     // "Yogurt, plain", not "Tofu yogurt"
    ["almond milk", 174832],// not "Candies, milk chocolate, with almonds"
    ["chopped butter", 173410],
  ])("%s → fdc %d", (name, fdcId) => {
    expect(pick(name)).toBe(fdcId);
  });

  it("does not match a food that only mentions the ingredient in its details", () => {
    // "Pickle relish, hot dog" is relish; with no real hot dog in the index there is no match.
    expect(matchFood("hot dog", INDEX, NO_REVIEWED)).toMatchObject({ food: null, method: "none" });
  });

  it("never matches a brand or restaurant food", () => {
    expect(pick("steak fries")).toBeNull();
  });

  it("says when nothing matches instead of guessing", () => {
    expect(matchFood("paneer", INDEX, NO_REVIEWED)).toMatchObject({ food: null, method: "none", reason: "no generic USDA food is named 'paneer'" });
  });

  it("uses the reviewed table first", () => {
    const reviewed = new Map([[matchKey("milk"), 171269]]);
    expect(matchFood("milk", INDEX, reviewed)).toMatchObject({ method: "reviewed", food: { fdcId: 171269 } });
    expect(matchFood("Milk", INDEX, reviewed).method).toBe("reviewed");
  });
});

describe("nameWords", () => {
  it("reads USDA's 'Food, kind, details' naming", () => {
    expect(nameWords("Cheese, mozzarella, whole milk")).toEqual(["cheese", "mozzarella"]);
    expect(nameWords("Beverages, carbonated, cola, regular")).toEqual(["beverage", "carbonated", "cola"]);
    expect(nameWords("Candies, milk chocolate, with almonds")).toEqual(["candy", "milk", "chocolate"]);
  });
});

describe("findCategoryHeads", () => {
  it("treats a first part used for 5+ kinds of food as a category", () => {
    const cheeses = ["cheddar", "mozzarella", "swiss", "feta", "parmesan"].map((k, i) => food(i + 1, `Cheese, ${k}`, "cheese"));
    const relish = ["sweet", "hamburger", "hot dog"].map((k, i) => food(i + 10, `Pickle relish, ${k}`, "pickle relish"));
    const heads = findCategoryHeads([...cheeses, ...relish]);
    expect(heads.has("cheese")).toBe(true);
    expect(heads.has("pickle relish")).toBe(false);
  });
});

describe("representativeFood", () => {
  it("picks the plainest generic food of a group", () => {
    expect(representativeFood("milk", INDEX)?.fdcId).toBe(171265);
    expect(representativeFood("butter", INDEX)?.fdcId).toBe(173410);
  });
  it("is null for a group with only brand or restaurant foods", () => {
    expect(representativeFood("cracker barrel", INDEX)).toBeNull();
  });
});

describe("reviewed table", () => {
  it("skips an entry whose description no longer matches USDA's", () => {
    const map = loadReviewedMatches(INDEX, [
      { ingredient: "honey", fdcId: 169640, description: "Honey", needs_review: true },
      { ingredient: "cola", fdcId: 174852, description: "Cola", needs_review: true },
      { ingredient: "paneer", fdcId: 999, description: "Paneer", needs_review: true },
    ]);
    expect([...map.keys()]).toEqual(["honey"]);
  });

  it("has one entry per name and every entry still needs a human review", () => {
    const keys = REVIEWED_MATCHES.map((e) => matchKey(e.ingredient));
    expect(new Set(keys).size).toBe(keys.length);
    expect(REVIEWED_MATCHES.length).toBeGreaterThanOrEqual(200);
    expect(REVIEWED_MATCHES.every((e) => e.needs_review)).toBe(true);
  });
});
