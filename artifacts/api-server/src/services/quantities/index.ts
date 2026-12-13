/**
 * Phase 3a: recipe quantities and units.
 *   parseRecipe   free text → servings + structured lines (LLM with rule-based fallback)
 *   toGrams       one structured line → grams, with source and confidence
 * The optimizer (Phase 3c) builds on these.
 */
export { parseQuantity, type Quantity } from "./parse-quantity";
export { parseIngredientLine, type ParsedLine } from "./parse-line";
export { parseRecipeText, parseServings, type ParsedRecipe } from "./parse-recipe";
export { toGrams, type GramResult, type Confidence, type ConversionData } from "./to-grams";
export { parseRecipe, defaultLlm, LLM_PARSE_MODEL, type RecipeParse, type LlmComplete } from "./llm-parser";
export { matchUnit, normalizeUnit, UNITS } from "./units";
