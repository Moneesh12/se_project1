/**
 * Explanation Engine
 * ──────────────────
 * Generates human-readable, nutritionally-grounded explanations
 * for every substitution recommendation.
 *
 * Every recommendation includes:
 *   • WHY it was selected
 *   • WHAT nutritional improvement it provides
 */

import type { NutritionRow } from "./ml-engine";

// ─── TYPES ───────────────────────────────────────────────────────────────────

export interface ExplanationResult {
  /** Short reason string (one line) */
  reason: string;
  /** Detailed explanation paragraph */
  explanation: string;
  /** Key nutritional improvements */
  improvements: string[];
  /** Reduction percentages for each nutrient */
  reductions: Record<string, { original: number; substitute: number; changePercent: number; direction: "reduced" | "increased" | "unchanged" }>;
}

// ─── HELPERS ─────────────────────────────────────────────────────────────────

const isKnown = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** 2% of the FDA Daily Value per nutrient: smaller changes aren't worth a sentence. */
const MEANINGFUL_AMOUNT = { calories: 40, sugar: 1, sodium: 46, protein: 1, fat: 1.56, carbs: 5.5 } as const;

/** "a dairy", "an oil". */
const withArticle = (word: string) => `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word.toLowerCase()}`;

function pctChange(orig: number, sub: number): number {
  if (orig === 0) return sub === 0 ? 0 : 100;
  return Math.round(((sub - orig) / orig) * 100);
}

function formatNutrient(key: string): string {
  const labels: Record<string, string> = {
    calories: "calories",
    sugar: "sugar",
    sodium: "sodium",
    protein: "protein",
    fat: "fat",
    carbs: "carbohydrates",
  };
  return labels[key] ?? key;
}

function unitFor(key: string): string {
  if (key === "calories") return "kcal";
  if (key === "sodium") return "mg";
  return "g";
}

// ─── PUBLIC API ──────────────────────────────────────────────────────────────

/**
 * Generate a full explanation for a substitution.
 */
export function generateExplanation(
  originalName: string,
  substituteName: string,
  origNut: NutritionRow,
  subNut: NutritionRow,
  functionalRole: string | null | undefined,
  matchSource: string,
  flavorSimilarity?: number,
): ExplanationResult {
  const nutrients = ["calories", "sugar", "sodium", "protein", "fat", "carbs"] as const;
  const reductions: ExplanationResult["reductions"] = {};
  const improvements: string[] = [];

  for (const key of nutrients) {
    // A nutrient USDA didn't measure on either side is left out. Reading it as 0 turned
    // "sugar unknown" into "100% less sugar (0.0g vs 4.1g)", a false claim.
    const origVal = origNut[key];
    const subVal = subNut[key];
    if (!isKnown(origVal) || !isKnown(subVal)) continue;
    const change = pctChange(origVal, subVal);
    const direction: "reduced" | "increased" | "unchanged" =
      change < -5 ? "reduced" : change > 5 ? "increased" : "unchanged";

    reductions[key] = {
      original: origVal,
      substitute: subVal,
      changePercent: change,
      direction,
    };

    // Only changes worth saying out loud: more than 10% AND at least 2% of the FDA Daily
    // Value, the same bar the healthier gate uses. "20% less sodium (4mg vs 5mg)" or
    // "100% more protein (0.9g vs 0g)" are true but make a weak reason.
    if (Math.abs(subVal - origVal) < MEANINGFUL_AMOUNT[key]) continue;
    if (key === "protein" && change > 10) {
      improvements.push(`${Math.abs(change)}% more protein (${subVal.toFixed(1)}${unitFor(key)} vs ${origVal.toFixed(1)}${unitFor(key)})`);
    } else if (key !== "protein" && change < -10) {
      improvements.push(`${Math.abs(change)}% less ${formatNutrient(key)} (${subVal.toFixed(1)}${unitFor(key)} vs ${origVal.toFixed(1)}${unitFor(key)})`);
    }
  }

  // Build the one-line reason
  const reason = buildReason(originalName, substituteName, reductions, functionalRole, matchSource, flavorSimilarity);

  // Build the detailed explanation
  const explanation = buildDetailedExplanation(
    originalName, substituteName, reductions, improvements, functionalRole, matchSource
  );

  return { reason, explanation, improvements, reductions };
}

// ─── REASON BUILDER ──────────────────────────────────────────────────────────

function buildReason(
  origName: string,
  subName: string,
  reductions: ExplanationResult["reductions"],
  role: string | null | undefined,
  source: string,
  flavorSimilarity?: number,
): string {
  const parts: string[] = [];

  // Lead with the functional role context
  const roleStr = role ? ` as ${withArticle(role)}` : "";

  // Find the most significant improvement. Only meaningful amounts count: 2 mg → 0 mg
  // sodium is "100% lower" but not a reason to pick a food.
  const big = (k: keyof typeof MEANINGFUL_AMOUNT) => {
    const r = reductions[k];
    return r && Math.abs(r.substitute - r.original) >= MEANINGFUL_AMOUNT[k] ? r : undefined;
  };
  const sugarRed = big("sugar");
  const calRed = big("calories");
  const sodRed = big("sodium");
  const protGain = big("protein");

  if (sugarRed && sugarRed.direction === "reduced" && Math.abs(sugarRed.changePercent) > 30) {
    parts.push(`significantly lower sugar content`);
  }
  if (calRed && calRed.direction === "reduced" && Math.abs(calRed.changePercent) > 20) {
    parts.push(`fewer calories`);
  }
  if (sodRed && sodRed.direction === "reduced" && Math.abs(sodRed.changePercent) > 20) {
    parts.push(`lower sodium`);
  }
  if (protGain && protGain.direction === "increased" && protGain.changePercent > 20) {
    parts.push(`more protein`);
  }

  if (flavorSimilarity !== undefined && flavorSimilarity >= 0.5) {
    parts.push(`a compatible flavor profile`);
  }

  if (parts.length === 0) {
    if (source.includes("direct") || source.includes("Verified")) {
      return `${capitalize(subName)} is a verified healthy substitute for ${origName}${roleStr}.`;
    }
    if (flavorSimilarity !== undefined && flavorSimilarity >= 0.5) {
      return `${capitalize(subName)} shares a compatible flavor profile with ${origName}${roleStr}.`;
    }
    return `${capitalize(subName)} can serve${roleStr} with a comparable nutritional profile.`;
  }

  return `${capitalize(subName)} is recommended because it provides ${parts.join(" and ")} compared to ${origName}${roleStr}.`;
}

// ─── DETAILED EXPLANATION BUILDER ────────────────────────────────────────────

function buildDetailedExplanation(
  origName: string,
  subName: string,
  reductions: ExplanationResult["reductions"],
  improvements: string[],
  role: string | null | undefined,
  source: string,
): string {
  const sentences: string[] = [];

  // Opening
  const roleStr = role ? `, which also functions as ${withArticle(role)},` : "";
  sentences.push(`${capitalize(subName)}${roleStr} is a healthier alternative to ${origName}.`);

  // Key improvements
  if (improvements.length > 0) {
    sentences.push(`Key improvements: ${improvements.join("; ")}.`);
  }

  // Highlight dramatic differences
  const sugarRed = reductions.sugar;
  if (sugarRed && sugarRed.original > 0 && sugarRed.substitute === 0) {
    sentences.push(`It contains zero sugar compared to ${sugarRed.original.toFixed(0)}g per 100g in ${origName}.`);
  }

  const calRed = reductions.calories;
  if (calRed && calRed.direction === "reduced" && Math.abs(calRed.changePercent) > 50) {
    sentences.push(`Calorie content is reduced by ${Math.abs(calRed.changePercent)}%, from ${calRed.original.toFixed(0)} to ${calRed.substitute.toFixed(0)} kcal per 100g.`);
  }

  // Source context
  if (source.includes("direct") || source.includes("Verified")) {
    sentences.push("This is a verified substitution supported by nutritional data.");
  } else if (source.includes("Functional")) {
    sentences.push("This substitution preserves the same culinary function in your recipe.");
  } else if (source.includes("Nutritionally similar")) {
    sentences.push("This ingredient was identified through nutritional similarity analysis.");
  }

  return sentences.join(" ");
}

// ─── NUTRITIONAL COMPARISON ─────────────────────────────────────────────────

/**
 * Generate a structured nutritional comparison between two ingredients.
 */
export function generateNutritionalComparison(
  origName: string,
  subName: string,
  origNut: NutritionRow,
  subNut: NutritionRow,
): {
  original: { name: string; highlights: string[] };
  substitute: { name: string; highlights: string[] };
  improvementSummary: string;
} {
  const origHighlights: string[] = [];
  const subHighlights: string[] = [];

  const keys = ["calories", "sugar", "sodium", "protein", "fat", "carbs"] as const;
  for (const key of keys) {
    // Unknown is said as unknown, never as "zero sugar".
    if (!isKnown(origNut[key]) || !isKnown(subNut[key])) {
      if (key !== "fat" && key !== "carbs") {
        const label = `${formatNutrient(key).replace(/^./, (c) => c.toUpperCase())} not measured`;
        if (!isKnown(origNut[key])) origHighlights.push(label);
        if (!isKnown(subNut[key])) subHighlights.push(label);
      }
      continue;
    }
    const origVal = origNut[key] as number;
    const subVal = subNut[key] as number;

    if (key === "calories") {
      origHighlights.push(origVal > 300 ? "High calories" : origVal > 100 ? "Moderate calories" : "Low calories");
      subHighlights.push(subVal > 300 ? "High calories" : subVal > 100 ? "Moderate calories" : subVal === 0 ? "Zero calories" : "Low calories");
    } else if (key === "sugar") {
      origHighlights.push(origVal > 50 ? "Very high sugar" : origVal > 10 ? "High sugar" : origVal > 0 ? "Low sugar" : "No sugar");
      subHighlights.push(subVal > 50 ? "Very high sugar" : subVal > 10 ? "High sugar" : subVal > 0 ? "Low sugar" : "Zero sugar");
    } else if (key === "protein") {
      origHighlights.push(origVal > 15 ? "High protein" : origVal > 5 ? "Moderate protein" : "Low protein");
      subHighlights.push(subVal > 15 ? "High protein" : subVal > 5 ? "Moderate protein" : "Low protein");
    } else if (key === "sodium") {
      origHighlights.push(origVal > 500 ? "High sodium" : origVal > 100 ? "Moderate sodium" : "Low sodium");
      subHighlights.push(subVal > 500 ? "High sodium" : subVal > 100 ? "Moderate sodium" : "Low sodium");
    }
  }

  // Summary
  const betterCount = keys.filter((k) => {
    const o = origNut[k];
    const s = subNut[k];
    if (!isKnown(o) || !isKnown(s)) return false;
    return k === "protein" ? s > o : s < o;
  }).length;

  const improvementSummary =
    betterCount >= 4
      ? `${capitalize(subName)} is significantly healthier than ${origName} across most nutritional metrics.`
      : betterCount >= 2
        ? `${capitalize(subName)} offers notable improvements over ${origName} in several key nutrients.`
        : `${capitalize(subName)} provides a comparable nutritional profile to ${origName}.`;

  return {
    original: { name: origName, highlights: origHighlights },
    substitute: { name: subName, highlights: subHighlights },
    improvementSummary,
  };
}

// ─── UTILS ───────────────────────────────────────────────────────────────────

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
