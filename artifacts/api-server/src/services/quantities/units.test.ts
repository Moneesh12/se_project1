import { describe, expect, it } from "vitest";
import { matchUnit, normalizeUnit, UNITS } from "./units";

describe("matchUnit", () => {
  it.each([
    ["g", "g"], ["gm", "g"], ["grams", "g"], ["kg", "kg"], ["kilograms", "kg"], ["mg", "mg"],
    ["oz", "oz"], ["ounces", "oz"], ["lb", "lb"], ["lbs", "lb"], ["pounds", "lb"],
    ["ml", "ml"], ["millilitres", "ml"], ["milliliters", "ml"], ["l", "l"], ["litre", "l"], ["liters", "l"],
    ["tsp", "tsp"], ["teaspoons", "tsp"], ["tbsp", "tbsp"], ["tbs", "tbsp"], ["tablespoon", "tbsp"],
    ["cup", "cup"], ["cups", "cup"], ["c", "cup"], ["fl oz", "fl_oz"], ["fluid ounces", "fl_oz"],
    ["pint", "pint"], ["quarts", "quart"], ["pinch", "pinch"], ["dash", "dash"], ["handful", "handful"],
    ["pieces", "piece"], ["pcs", "piece"], ["whole", "piece"], ["cloves", "clove"], ["slices", "slice"],
    ["stalks", "stalk"], ["ribs", "stalk"], ["sprigs", "sprig"], ["leaves", "leaf"], ["heads", "head"],
    ["sticks", "stick"], ["ears", "ear"], ["bunches", "bunch"], ["cans", "can"], ["tins", "can"],
  ])("reads %s as %s", (word, unit) => {
    expect(matchUnit(`${word} of something`)?.unit).toBe(unit);
  });

  it("keeps the old single-letter convention: T is a tablespoon, t a teaspoon", () => {
    expect(matchUnit("T sugar")?.unit).toBe("tbsp");
    expect(matchUnit("t salt")?.unit).toBe("tsp");
  });

  it("includes a trailing dot", () => {
    expect(matchUnit("tbsp. oil")).toEqual({ unit: "tbsp", length: 5 });
    expect(matchUnit("oz. cheese")).toEqual({ unit: "oz", length: 3 });
  });

  it("only matches whole words", () => {
    expect(matchUnit("cream")).toBeNull(); // not "c" + "ream"
    expect(matchUnit("garlic")).toBeNull(); // not "g" + "arlic"
    expect(matchUnit("lemon")).toBeNull(); // not "l" + "emon"
    expect(matchUnit("tomatoes")).toBeNull(); // not "t" + "omatoes"
  });

  it("prefers the longest unit", () => {
    expect(matchUnit("fl oz milk")?.unit).toBe("fl_oz");
    expect(matchUnit("tablespoons oil")?.unit).toBe("tbsp");
  });
});

describe("normalizeUnit", () => {
  it("maps free text to a unit key", () => {
    expect(normalizeUnit("Cups")).toBe("cup");
    expect(normalizeUnit(" tbsp. ")).toBe("tbsp");
    expect(normalizeUnit("fl oz")).toBe("fl_oz");
  });
  it("returns null for anything that is not exactly a unit", () => {
    expect(normalizeUnit("katori")).toBeNull();
    expect(normalizeUnit("cups flour")).toBeNull();
    expect(normalizeUnit(null)).toBeNull();
    expect(normalizeUnit("")).toBeNull();
  });
});

describe("unit factors are exact definitions", () => {
  it("mass", () => {
    expect(UNITS.oz.factor).toBe(28.349523125);
    expect(UNITS.lb.factor).toBe(453.59237);
    expect(UNITS.lb.factor! / UNITS.oz.factor!).toBeCloseTo(16, 12);
    expect(UNITS.kg.factor).toBe(1000);
  });
  it("US customary volume", () => {
    expect(UNITS.cup.factor).toBeCloseTo(236.5882365, 7);
    expect(UNITS.cup.factor! / UNITS.tbsp.factor!).toBeCloseTo(16, 12);
    expect(UNITS.tbsp.factor! / UNITS.tsp.factor!).toBeCloseTo(3, 12);
    expect(UNITS.cup.factor! / UNITS.fl_oz.factor!).toBeCloseTo(8, 12);
    expect(UNITS.quart.factor! / UNITS.cup.factor!).toBeCloseTo(4, 12);
  });
});
