import { describe, expect, it } from "vitest";
import { parseUsdaMeasure } from "./usda-portions";

// Real `modifier` strings from SR Legacy food_portion.csv.
describe("parseUsdaMeasure", () => {
  it.each([
    ["cup", { unit: "cup" }],
    ["cup packed", { unit: "cup", qualifier: "packed" }],
    ["cup, chopped", { unit: "cup", qualifier: "chopped" }],
    ["tbsp chopped", { unit: "tbsp", qualifier: "chopped" }],
    ["tablespoon", { unit: "tbsp" }],
    ["tsp unpacked", { unit: "tsp", qualifier: "unpacked" }],
    ["fl oz", { unit: "fl_oz" }],
    ["quart", { unit: "quart" }],
    ["large", { unit: "piece", size: "large" }],
    ['medium (2-1/2" dia)', { unit: "piece", size: "medium", qualifier: '(2-1/2" dia)' }],
    ["extra large", { unit: "piece", size: "extra large" }],
    ["clove", { unit: "clove" }],
    ["cloves", { unit: "clove" }],
    ['slice, large (1/4" thick)', { unit: "slice", qualifier: 'large (1/4" thick)' }],
    ["stalk, large (11\"-12\" long)", { unit: "stalk", qualifier: "large (11\"-12\" long)" }],
    ["fruit (2-1/8\" dia)", { unit: "piece", qualifier: "(2-1/8\" dia)" }],
  ])("%j", (modifier, expected) => {
    expect(parseUsdaMeasure(modifier)).toEqual(expected);
  });

  it.each(["oz", "lb", "serving", "nlea serving", "package (10 oz)", ""])("skips %j (a weight, or too vague)", (modifier) => {
    expect(parseUsdaMeasure(modifier)).toBeNull();
  });
});
