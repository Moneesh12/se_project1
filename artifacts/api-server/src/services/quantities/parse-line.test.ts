import { describe, expect, it } from "vitest";
import { parseIngredientLine } from "./parse-line";

const parse = (line: string) => {
  const r = parseIngredientLine(line);
  if (!r) return null;
  const { raw: _raw, ...rest } = r;
  return rest;
};

describe("parseIngredientLine", () => {
  it.each([
    ["2 cups brown sugar", { quantity: 2, unit: "cup", ingredient: "brown sugar", preparation: null }],
    ["1 1/2 cups milk", { quantity: 1.5, unit: "cup", ingredient: "milk", preparation: null }],
    ["½ tsp salt", { quantity: 0.5, unit: "tsp", ingredient: "salt", preparation: null }],
    ["200g paneer", { quantity: 200, unit: "g", ingredient: "paneer", preparation: null }],
    ["1 kg chicken", { quantity: 1, unit: "kg", ingredient: "chicken", preparation: null }],
    ["2 tbsp. olive oil", { quantity: 2, unit: "tbsp", ingredient: "olive oil", preparation: null }],
    ["1 cup of rice", { quantity: 1, unit: "cup", ingredient: "rice", preparation: null }],
    ["2 cloves garlic, minced", { quantity: 2, unit: "clove", ingredient: "garlic", preparation: "minced" }],
    ["3 eggs", { quantity: 3, unit: null, ingredient: "eggs", preparation: null }],
    ["a pinch of salt", { quantity: 1, unit: "pinch", ingredient: "salt", preparation: null }],
  ])("parses %j", (line, expected) => {
    expect(parse(line)).toEqual(expected);
  });

  it("reads a size word", () => {
    expect(parse("1 large onion, finely chopped")).toEqual({
      quantity: 1, unit: null, size: "large", ingredient: "onion", preparation: "finely chopped",
    });
    expect(parse("2 medium-sized potatoes")).toMatchObject({ quantity: 2, size: "medium", ingredient: "potatoes" });
    expect(parse("1 extra-large egg")).toMatchObject({ size: "extra large", ingredient: "egg" });
  });

  it("moves leading preparation words out of the name", () => {
    expect(parse("1 cup finely chopped onion")).toMatchObject({ ingredient: "onion", preparation: "finely chopped" });
    expect(parse("2 cups packed brown sugar")).toMatchObject({ ingredient: "brown sugar", preparation: "packed" });
  });

  it("keeps words that change the food in the name", () => {
    // "ground", "cooked", "dried" change the nutrition, so they are not preparation.
    expect(parse("1 tsp ground cumin")).toMatchObject({ ingredient: "ground cumin", preparation: null });
    expect(parse("1 cup cooked rice")).toMatchObject({ ingredient: "cooked rice" });
  });

  it("reads a package weight in brackets", () => {
    expect(parse("1 (14 oz) can diced tomatoes")).toEqual({
      quantity: 1, unit: "can", ingredient: "tomatoes", preparation: "diced", packageSize: { quantity: 14, unit: "oz" },
    });
    expect(parse("2 (400 g) tins chickpeas")).toMatchObject({ quantity: 2, unit: "can", packageSize: { quantity: 400, unit: "g" } });
    expect(parse("1 (14-ounce) can coconut milk")).toMatchObject({ packageSize: { quantity: 14, unit: "oz" } });
  });

  it("treats other brackets as preparation", () => {
    expect(parse("1 cup butter (softened)")).toMatchObject({ ingredient: "butter", preparation: "softened" });
    expect(parse("2 (large) eggs")).toMatchObject({ quantity: 2, ingredient: "eggs", preparation: "large" });
  });

  it("keeps a range", () => {
    expect(parse("2-3 tbsp oil")).toMatchObject({ quantity: 2, quantityMax: 3, unit: "tbsp", ingredient: "oil" });
  });

  it("reads lines with no amount", () => {
    expect(parse("salt to taste")).toEqual({ quantity: null, unit: null, ingredient: "salt", preparation: "to taste" });
    expect(parse("fresh coriander, for garnish")).toMatchObject({ quantity: null, ingredient: "fresh coriander", preparation: "for garnish" });
  });

  it("strips bullets and list numbers", () => {
    expect(parse("- 2 cups flour")).toMatchObject({ quantity: 2, ingredient: "flour" });
    expect(parse("• 1 onion")).toMatchObject({ quantity: 1, ingredient: "onion" });
    expect(parse("3. 2 cups flour")).toMatchObject({ quantity: 2, ingredient: "flour" });
    // "1.5" is a decimal, not list item 1.
    expect(parse("1.5 cups flour")).toMatchObject({ quantity: 1.5, ingredient: "flour" });
  });

  it("returns null for an empty line", () => {
    expect(parseIngredientLine("   ")).toBeNull();
    expect(parseIngredientLine("2 cups")).toBeNull();
  });
});
