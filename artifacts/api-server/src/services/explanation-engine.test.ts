import { describe, expect, it } from "vitest";
import { generateExplanation, generateNutritionalComparison } from "./explanation-engine";

// Heavy cream's matched USDA food has no sugar value; half and half has 4.13 g.
const CREAM = { calories: 340, fat: 36, sugar: null, sodium: 27, protein: 2.8, carbs: 2.8 };
const HALF = { calories: 131, fat: 11.5, sugar: 4.13, sodium: 61, protein: 3.1, carbs: 4.3 };

describe("unknown nutrients are never read as 0", () => {
  it("doesn't claim a sugar change when the original's sugar is unknown", () => {
    const e = generateExplanation("heavy cream", "half and half", CREAM, HALF, "dairy", "USDA");
    expect(e.reductions.sugar).toBeUndefined();
    expect(e.improvements.join(" ")).not.toMatch(/sugar/);
    expect(e.reductions.calories?.direction).toBe("reduced");
  });
  it("says 'not measured' instead of 'zero sugar'", () => {
    const c = generateNutritionalComparison("heavy cream", "half and half", CREAM, HALF);
    expect(c.original.highlights).toContain("Sugar not measured");
    expect(c.substitute.highlights.join(" ")).not.toMatch(/Zero sugar|No sugar/);
  });
  it("still says zero when USDA measured zero (stevia)", () => {
    const c = generateNutritionalComparison("sugar", "stevia", { calories: 387, sugar: 100 }, { calories: 0, sugar: 0 });
    expect(c.substitute.highlights).toContain("Zero sugar");
  });
});

describe("reasons cite only meaningful changes", () => {
  it("doesn't call 5 mg → 4 mg sodium a reason", () => {
    const e = generateExplanation("rice", "brown rice", { calories: 365, sodium: 5, protein: 7.1 }, { calories: 367, sodium: 4, protein: 7.5 }, "grain", "USDA");
    expect(e.improvements).toEqual([]);
    expect(e.reason).not.toMatch(/sodium/);
  });
  it("uses 'an' before a vowel", () => {
    const e = generateExplanation("lard", "olive oil", { calories: 902 }, { calories: 884 }, "oil", "USDA");
    expect(e.reason).toMatch(/as an oil/);
  });
});
