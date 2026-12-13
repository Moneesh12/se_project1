import { describe, expect, it } from "vitest";
import { parseIngredientLine, type ParsedLine } from "./parse-line";
import { rankFoods, selectPortion, type PortionIndex } from "./portions";
import { toGrams, type ConversionData } from "./to-grams";
import { UNITS } from "./units";

/** A tiny, hand-made USDA-shaped index so each conversion path can be tested alone. */
const FIXTURE: PortionIndex = {
  sugar: [
    { fdcId: 2, description: "sugars, brown", portions: [
      { unit: "cup", qualifier: "packed", grams: 220, seq: 2 },
      { unit: "cup", qualifier: "unpacked", grams: 145, seq: 3 },
      { unit: "tsp", qualifier: "packed", grams: 4.6, seq: 4 },
    ] },
    { fdcId: 1, description: "sugars, granulated", portions: [{ unit: "cup", grams: 200, seq: 1 }] },
  ],
  onion: [
    { fdcId: 10, description: "onions, raw", portions: [
      { unit: "cup", qualifier: "chopped", grams: 160, seq: 1 },
      { unit: "cup", qualifier: "sliced", grams: 115, seq: 2 },
      { unit: "piece", size: "large", grams: 150, seq: 4 },
      { unit: "piece", size: "medium", qualifier: "(2-1/2\" dia)", grams: 110, seq: 6 },
      { unit: "piece", size: "small", grams: 70, seq: 8 },
    ] },
    { fdcId: 11, description: "onions, dehydrated flakes", portions: [{ unit: "tbsp", grams: 5, seq: 1 }] },
  ],
  garlic: [{ fdcId: 20, description: "garlic, raw", portions: [
    { unit: "tsp", grams: 2.8, seq: 2 },
    { unit: "clove", grams: 3, seq: 3 },
  ] }],
  milk: [
    { fdcId: 31, description: "milk, whole, 3.25% milkfat, with added vitamin d", portions: [{ unit: "cup", grams: 244, seq: 1 }] },
    { fdcId: 30, description: "milk, dry, whole", portions: [{ unit: "cup", grams: 128, seq: 1 }] },
  ],
  egg: [
    { fdcId: 40, description: "egg, whole, raw, fresh", portions: [
      { unit: "piece", size: "large", grams: 50, seq: 1 },
      { unit: "piece", size: "medium", grams: 44, seq: 6 },
    ] },
    { fdcId: 41, description: "egg, duck, whole, fresh, raw", portions: [{ unit: "piece", grams: 70, seq: 1 }] },
  ],
  salt: [{ fdcId: 50, description: "salt, table", portions: [{ unit: "tsp", grams: 6, seq: 1 }] }],
};

const DATA: ConversionData = {
  portions: FIXTURE,
  density: [
    { ingredient: "garam masala", gramsPerCup: 96, source: "test fixture, not real data", needs_review: false },
    { ingredient: "ghee", gramsPerCup: 205, source: "test fixture, not real data", needs_review: true },
  ],
  pieces: [{ ingredient: "egg", unit: "piece", grams: 50, source: "test fixture, not real data", needs_review: false }],
};

const line = (text: string): ParsedLine => parseIngredientLine(text)!;
const grams = (text: string, group: string | null) => toGrams(line(text), group, DATA);

describe("toGrams: mass units are exact", () => {
  it.each([
    ["200 g rice", 200], ["1.5 kg chicken", 1500], ["250 mg saffron", 0.3], ["8 oz cheese", 226.8], ["1 lb beef", 453.6],
  ])("%s", (text, g) => {
    expect(grams(text, null)).toMatchObject({ grams: g, confidence: "exact" });
  });

  it("uses a package weight on the line", () => {
    expect(grams("2 (14 oz) cans tomatoes", null)).toMatchObject({ grams: 793.8, confidence: "exact" });
  });
});

describe("toGrams: USDA measures", () => {
  it("uses the measure that matches the preparation", () => {
    expect(grams("2 cups packed brown sugar", "sugar")).toMatchObject({ grams: 440, confidence: "data", fdcId: 2 });
    expect(grams("1 cup unpacked brown sugar", "sugar")).toMatchObject({ grams: 145, confidence: "data" });
    expect(grams("1 cup onion, sliced", "onion")).toMatchObject({ grams: 115, confidence: "data" });
    expect(grams("1 cup chopped onion", "onion")).toMatchObject({ grams: 160, confidence: "data" });
  });

  it("says so when USDA's measure is ambiguous and the line doesn't settle it", () => {
    const r = grams("1 cup brown sugar", "sugar");
    expect(r).toMatchObject({ grams: 220, confidence: "assumed" });
    expect(r.notes.join(" ")).toContain('"packed"');
  });

  it("picks the food in the group that the line names", () => {
    expect(grams("1 cup sugar", "sugar")).toMatchObject({ grams: 200, fdcId: 1 });
    expect(grams("1 cup brown sugar", "sugar")).toMatchObject({ fdcId: 2 });
    expect(grams("1 cup milk", "milk")).toMatchObject({ grams: 244, fdcId: 31 });
    expect(grams("1 cup whole milk", "milk")).toMatchObject({ grams: 244, fdcId: 31 });
  });

  it("scales exactly between volume units on the same food", () => {
    const r = grams("2 tbsp sugar", "sugar");
    expect(r.grams).toBeCloseTo((200 / 16) * 2, 1);
    expect(r).toMatchObject({ confidence: "data" });
    expect(r.source).toContain("scaled from 1 cup");
    const ml = grams("100 ml milk", "milk");
    expect(ml.grams).toBeCloseTo((244 * 100) / UNITS.cup.factor!, 1);
  });

  it("weighs counted items", () => {
    expect(grams("3 cloves garlic", "garlic")).toMatchObject({ grams: 9, confidence: "data" });
    expect(grams("1 large onion", "onion")).toMatchObject({ grams: 150, confidence: "data" });
    expect(grams("2 small onions", "onion")).toMatchObject({ grams: 140, confidence: "data" });
  });

  it("assumes medium when the line gives no size, and says so", () => {
    const r = grams("1 onion", "onion");
    expect(r).toMatchObject({ grams: 110, confidence: "assumed" });
    expect(r.notes.join(" ")).toContain("size not given; used medium");
  });

  it("finds a food by name when the ingredient has no group", () => {
    const r = grams("1 cup onion", null);
    expect(r).toMatchObject({ confidence: "assumed", fdcId: 10 });
    expect(r.notes.join(" ")).toContain("matched USDA food by name");
  });
});

describe("toGrams: reviewed tables", () => {
  it("uses the piece table before assuming a size", () => {
    // A reviewed "egg = 50 g" entry wins over "medium (44 g)", and the duck egg is never used.
    expect(grams("2 eggs", "egg")).toMatchObject({ grams: 100, confidence: "data" });
  });

  it("uses the density table when USDA has no volume measure", () => {
    expect(grams("2 tbsp garam masala", null)).toMatchObject({ grams: 12, confidence: "data" });
  });

  it("marks an unreviewed table entry as an estimate", () => {
    const r = grams("1 cup ghee", null);
    expect(r).toMatchObject({ grams: 205, confidence: "estimate" });
    expect(r.notes).toContain("table entry not reviewed yet");
  });
});

describe("toGrams: estimates and unknowns are flagged, never silent", () => {
  it("counts a pinch as 1/16 tsp and a dash as 1/8 tsp, as estimates", () => {
    expect(grams("1 pinch salt", "salt")).toMatchObject({ grams: 0.4, confidence: "estimate" });
    expect(grams("1 dash salt", "salt")).toMatchObject({ grams: 0.8, confidence: "estimate" });
  });

  it("uses the middle of a range and says so", () => {
    const r = grams("2-3 tsp salt", "salt");
    expect(r).toMatchObject({ grams: 15, confidence: "assumed" });
    expect(r.notes[0]).toContain("used the middle");
  });

  it.each([
    ["salt to taste", "salt", "no amount given"],
    ["a handful of spinach", null, "no standard size"],
    ["1 cup unobtainium", null, "no USDA or table volume weight"],
    ["2 slices garlic", "garlic", "USDA has no slice weight"],
    ["1 jumbo onion", "onion", "USDA has no jumbo piece weight"],
    ["1 pinch unobtainium", null, "no teaspoon weight"],
  ])("%s → unknown", (text, group, reason) => {
    const r = grams(text, group);
    expect(r.grams).toBeNull();
    expect(r.confidence).toBe("unknown");
    expect(r.notes.join(" ")).toContain(reason);
  });

  it("reports a unit it does not know", () => {
    const r = toGrams({ raw: "1 katori dal", ingredient: "dal", quantity: 1, unit: "katori", preparation: null }, null, DATA);
    expect(r).toMatchObject({ grams: null, confidence: "unknown" });
    expect(r.notes).toContain("unknown unit 'katori'");
  });
});

describe("rankFoods / selectPortion", () => {
  it("prefers the plain form of a food", () => {
    expect(rankFoods("milk", "milk", FIXTURE)?.foods[0].fdcId).toBe(31);
    expect(rankFoods("egg", "egg", FIXTURE)?.foods[0].fdcId).toBe(40);
  });
  it("breaks ties by fdcId, so the answer never changes between runs", () => {
    const index: PortionIndex = { x: [
      { fdcId: 9, description: "x, a1", portions: [] },
      { fdcId: 3, description: "x, b1", portions: [] },
    ] };
    expect(rankFoods("x", "x", index)?.foods.map((f) => f.fdcId)).toEqual([3, 9]);
  });
  it("needs every word of the name outside the group", () => {
    expect(rankFoods("red onion", null, FIXTURE)).toBeNull();
  });
  it("treats a bracket-only qualifier as plain", () => {
    expect(selectPortion(FIXTURE.onion[0], "piece", { size: "medium" })?.portion.grams).toBe(110);
  });
});

describe("toGrams on the real USDA data (pins a few known SR Legacy values)", () => {
  it.each([
    ["1 cup packed brown sugar", "sugar", 220],
    ["1 cup sugar", "sugar", 200],
    ["1 clove garlic", "garlic", 3],
    ["1 medium onion", "onion", 110],
    ["1 cup whole milk", "milk", 244],
    ["1 tbsp honey", "honey", 21],
    ["1 tsp salt", "salt", 6],
  ])("%s = %d g", (text, group, g) => {
    expect(toGrams(line(text), group).grams).toBe(g);
  });

  it("uses the reviewed-table egg (large, 50 g), flagged until someone reviews it", () => {
    expect(toGrams(line("2 eggs"), "egg")).toMatchObject({ grams: 100, confidence: "estimate" });
  });
});

describe("plain USDA measures", () => {
  const cream: PortionIndex = { cream: [{ fdcId: 60, description: "cream, fluid, heavy whipping", portions: [
    { unit: "cup", qualifier: "whipped", grams: 120, seq: 1 },
    { unit: "cup", qualifier: "fluid (yields 2 cups whipped)", grams: 238, seq: 2 },
  ] }] };
  const data: ConversionData = { portions: cream, density: [], pieces: [] };

  it("prefers a measure worded only with default-form words over a transformed one", () => {
    expect(toGrams(line("1 cup heavy cream"), "cream", data)).toMatchObject({ grams: 238, confidence: "data" });
  });
  it("still uses the transformed measure when the line asks for it", () => {
    expect(toGrams(line("1 cup cream, whipped"), "cream", data)).toMatchObject({ grams: 120, confidence: "data" });
  });
});

describe("a database group that looks wrong for the name is flagged, not trusted blindly", () => {
  const index: PortionIndex = {
    "honey roll sausage": [{ fdcId: 70, description: "honey roll sausage, beef", portions: [{ unit: "slice", grams: 23, seq: 1 }] }],
    honey: [{ fdcId: 71, description: "honey", portions: [{ unit: "tbsp", grams: 21, seq: 1 }] }],
    butter: [{ fdcId: 72, description: "butter, salted", portions: [{ unit: "tbsp", grams: 14.2, seq: 1 }] }],
    rice: [
      { fdcId: 73, description: "rice, white, long-grain, regular, raw, enriched", portions: [{ unit: "cup", grams: 185, seq: 1 }] },
    ],
    "wild rice": [{ fdcId: 74, description: "wild rice, raw", portions: [{ unit: "cup", grams: 160, seq: 1 }] }],
  };
  const data: ConversionData = { portions: index, density: [], pieces: [] };

  it("weighs by name when the group has words the line doesn't (honey → honey roll sausage)", () => {
    const r = toGrams(line("2 tbsp honey"), "honey roll sausage", data);
    expect(r).toMatchObject({ grams: 42, confidence: "assumed", fdcId: 71, groupMismatch: true });
    expect(r.notes[0]).toContain("Check the ingredient match");
  });

  it("flags a group with nothing named like the line (ghee → butter) but still uses it", () => {
    const r = toGrams(line("2 tbsp ghee"), "butter", data);
    expect(r).toMatchObject({ grams: 28.4, confidence: "assumed", groupMismatch: true });
  });

  it("trusts a group made only of the line's own words, even if another food has fewer extras", () => {
    const r = toGrams(line("1 cup rice"), "rice", data);
    expect(r).toMatchObject({ grams: 185, confidence: "data", fdcId: 73 });
    expect(r.groupMismatch).toBeUndefined();
  });

  it("matches recipe cut words to USDA's wording (diced → chopped)", () => {
    expect(toGrams(line("1 cup diced onion"), "onion", DATA)).toMatchObject({ grams: 160, confidence: "data" });
  });
});
