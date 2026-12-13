import { describe, expect, it } from "vitest";
import { isSafeAlias, normalizeIngredientSync } from "./normalizer";

describe("isSafeAlias: an alias may drop words, never add or swap them", () => {
  it.each([
    ["medium acorn squash", "acorn squash"],
    ["rice white", "white rice"],
    ["chocolate chips", "chocolate chip"],
    ["acini_di_pepe_pasta", "acini di pepe pasta"],
  ])("%s → %s is kept", (alias, target) => expect(isSafeAlias(alias, target)).toBe(true));

  it.each([
    ["maple syrup", "apple syrup"],
    ["cornflour", "acorn flour"],
    ["chipotle powder", "achiote powder"],
    ["coffee creamer", "coffee cream"],
  ])("%s → %s is dropped", (alias, target) => expect(isSafeAlias(alias, target)).toBe(false));
});

describe("static aliases", () => {
  it.each(["vegetable oil", "canola oil", "sunflower oil", "peanut oil", "corn oil"])("%s is not turned into olive oil", (oil) => {
    expect(normalizeIngredientSync(oil)).toBe(oil);
  });
  it("still folds olive oil variants together", () => {
    expect(normalizeIngredientSync("extra virgin olive oil")).toBe("olive oil");
  });
});
