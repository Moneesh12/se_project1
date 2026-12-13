import { describe, expect, it } from "vitest";
import { parseRecipeText, parseServings, splitCommaList } from "./parse-recipe";

describe("parseServings", () => {
  it.each([
    ["Serves 4", 4],
    ["serves: 6", 6],
    ["Servings: 2", 2],
    ["Yield: 8", 8],
    ["Makes 12", 12],
    ["4 servings", 4],
    ["for 3 people", 3],
  ])("reads %j", (line, n) => {
    expect(parseServings(line)).toBe(n);
  });
  it("ignores lines without servings and absurd numbers", () => {
    expect(parseServings("2 cups flour")).toBeNull();
    expect(parseServings("serves 0")).toBeNull();
    expect(parseServings("serves 500")).toBeNull();
  });
});

describe("splitCommaList", () => {
  it("splits on commas and semicolons", () => {
    expect(splitCommaList("2 cups flour, 1 cup milk; 2 eggs")).toEqual(["2 cups flour", "1 cup milk", "2 eggs"]);
  });
  it("keeps preparation with its ingredient", () => {
    expect(splitCommaList("2 cloves garlic, minced, 1 onion, finely chopped, salt")).toEqual([
      "2 cloves garlic, minced",
      "1 onion, finely chopped",
      "salt",
    ]);
    expect(splitCommaList("salt, to taste")).toEqual(["salt, to taste"]);
  });
  it("does not glue a new unmeasured ingredient onto the last one", () => {
    expect(splitCommaList("salt, pepper, cumin")).toEqual(["salt", "pepper", "cumin"]);
  });
});

describe("parseRecipeText", () => {
  it("reads a multi-line recipe with servings and headings", () => {
    const r = parseRecipeText(`Serves 4
Ingredients:
- 2 cups chickpeas
- 1 large onion, chopped
- 2 cloves garlic, minced
For the tempering:
- 1 tsp cumin seeds
- salt to taste`);
    expect(r.servings).toBe(4);
    expect(r.ingredients.map((i) => i.ingredient)).toEqual(["chickpeas", "onion", "garlic", "cumin seeds", "salt"]);
    expect(r.skipped).toEqual(["Serves 4", "Ingredients:", "For the tempering:"]);
  });

  it("does not split commas inside a line of a multi-line recipe", () => {
    const r = parseRecipeText("2 cloves garlic, minced\n1 cup milk");
    expect(r.ingredients).toHaveLength(2);
    expect(r.ingredients[0]).toMatchObject({ ingredient: "garlic", preparation: "minced" });
  });

  it("reads the one-line comma format /analyze-recipe takes", () => {
    const r = parseRecipeText("2 cups brown sugar, 1 cup milk, 1 tbsp salt");
    expect(r.servings).toBeNull();
    expect(r.ingredients.map((i) => [i.quantity, i.unit, i.ingredient])).toEqual([
      [2, "cup", "brown sugar"],
      [1, "cup", "milk"],
      [1, "tbsp", "salt"],
    ]);
  });

  it("returns nothing for empty text", () => {
    expect(parseRecipeText("  \n ")).toEqual({ servings: null, ingredients: [], skipped: [] });
  });
});
