import { describe, expect, it } from "vitest";
import { parseQuantity } from "./parse-quantity";

describe("parseQuantity", () => {
  it.each([
    ["2 cups", 2, 1],
    ["12 g", 12, 2],
    ["1.5 cups", 1.5, 3],
    [".5 tsp", 0.5, 2],
    ["1/2 cup", 0.5, 3],
    ["3/4 cup", 0.75, 3],
    ["1 1/2 cups", 1.5, 5],
    ["2 3/4 cups", 2.75, 5],
    ["1-1/2 cups", 1.5, 5],
    ["1 / 3 cup", 1 / 3, 5],
    ["1⁄2 cup", 0.5, 3],
  ])("reads %s", (text, value, length) => {
    expect(parseQuantity(text)).toEqual({ value, length });
  });

  it.each([
    ["½ cup", 0.5],
    ["¼ tsp", 0.25],
    ["¾ cup", 0.75],
    ["⅓ cup", 1 / 3],
    ["⅔ cup", 2 / 3],
    ["⅛ tsp", 0.125],
    ["1½ cups", 1.5],
    ["1 ½ cups", 1.5],
    ["2¼ cups", 2.25],
  ])("reads the unicode fraction in %s", (text, value) => {
    expect(parseQuantity(text)?.value).toBeCloseTo(value, 10);
  });

  it.each([
    ["2-3 tbsp", 2, 3],
    ["2 - 3 tbsp", 2, 3],
    ["2–3 tbsp", 2, 3],
    ["2 to 3 tbsp", 2, 3],
    ["1/2-1 tsp", 0.5, 1],
    ["1½-2 cups", 1.5, 2],
  ])("reads the range in %s", (text, value, max) => {
    expect(parseQuantity(text)).toMatchObject({ value, max });
  });

  it("does not read a falling pair as a range", () => {
    expect(parseQuantity("3-2 cups")).toEqual({ value: 3, length: 1 });
  });

  it.each([
    ["a pinch", 1],
    ["an onion", 1],
    ["one cup", 1],
    ["two eggs", 2],
    ["twelve eggs", 12],
    ["half a cup", 0.5],
    ["a dozen eggs", 12],
    ["dozen eggs", 12],
  ])("reads the word in %s", (text, value) => {
    expect(parseQuantity(text)?.value).toBe(value);
  });

  it.each(["salt", "apple", "another egg", "", "0 cups", "onion 2"])("finds no amount in %j", (text) => {
    expect(parseQuantity(text)).toBeNull();
  });
});
