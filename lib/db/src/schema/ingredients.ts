import { pgTable, text, serial, integer, real, boolean, index, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

// ─── INGREDIENTS ─────────────────────────────────────────────────────────────

export const ingredientsTable = pgTable("ingredients", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  canonicalName: text("canonical_name"),
  category: text("category").notNull(),
  /** e.g. "Sweetener", "Thickener", "Fat Source", "Liquid/Base", "Binder", "Flavor Enhancer", "Protein Source" */
  functionalRole: text("functional_role"),
});

// ─── NUTRITION (per 100 g) ────────────────────────────────────────────────────

export const nutritionTable = pgTable("nutrition", {
  id: serial("id").primaryKey(),
  ingredientId: integer("ingredient_id").notNull(),
  calories: real("calories"),
  protein: real("protein"),
  carbs: real("carbs"),
  fat: real("fat"),
  sugar: real("sugar"),
  sodium: real("sodium"),
});

// ─── USDA FOODS (one row per USDA food, per 100 g) ───────────────────────────
// Every generic food from USDA FoodData Central Foundation Foods and SR Legacy, with
// its own nutrition. Ingredient matching picks ONE of these foods ("Honey", fdc 169640)
// instead of averaging a whole name group. Filled by scripts/importers/usda-foods.ts.

export const usdaFoodsTable = pgTable(
  "usda_foods",
  {
    fdcId: integer("fdc_id").primaryKey(),
    /** "foundation" or "sr_legacy" */
    dataType: text("data_type").notNull(),
    description: text("description").notNull(),
    /** USDA's food category, e.g. "Dairy and Egg Products" */
    foodCategory: text("food_category").notNull(),
    /** The app's coarse category (same rule as the ingredients table) */
    category: text("category").notNull(),
    /** The ingredients.name this food belongs under (first part of the description) */
    groupName: text("group_name").notNull(),
    /** False for brands, restaurant and fast food, baby food and mixed dishes */
    generic: boolean("generic").notNull(),
    calories: real("calories"),
    protein: real("protein"),
    carbs: real("carbs"),
    fat: real("fat"),
    sugar: real("sugar"),
    sodium: real("sodium"),
    /** Total dietary fiber, g per 100 g (USDA nutrient 1079) */
    fiber: real("fiber"),
    /** Total saturated fatty acids, g per 100 g (USDA nutrient 1258) */
    saturatedFat: real("saturated_fat"),
  },
  (t) => [index("usda_foods_group_name_idx").on(t.groupName)],
);

// ─── SUBSTITUTIONS ────────────────────────────────────────────────────────────

export const substitutionsTable = pgTable("substitutions", {
  id: serial("id").primaryKey(),
  originalIngredient: text("original_ingredient").notNull(),
  substituteIngredient: text("substitute_ingredient").notNull(),
  confidence: real("confidence").default(0.5),
  source: text("source").default("seed"),
});

// ─── FEEDBACK ────────────────────────────────────────────────────────────────

export const feedbackTable = pgTable("feedback", {
  id: serial("id").primaryKey(),
  ingredient: text("ingredient").notNull(),
  substitute: text("substitute").notNull(),
  rating: integer("rating").notNull(),
});

// ─── INGREDIENT ALIASES ──────────────────────────────────────────────────────
// Maps variant names (e.g. "brown sugar", "caster sugar") to a canonical name ("sugar").

export const ingredientAliasesTable = pgTable("ingredient_aliases", {
  id: serial("id").primaryKey(),
  alias: text("alias").notNull().unique(),
  canonicalName: text("canonical_name").notNull(),
});

// ─── INGREDIENT ROLES ────────────────────────────────────────────────────────
// Explicit functional role assignments (e.g. "sugar" → "sweetener").

export const ingredientRolesTable = pgTable("ingredient_roles", {
  id: serial("id").primaryKey(),
  ingredientName: text("ingredient_name").notNull().unique(),
  role: text("role").notNull(),
});

// ─── ZOD INSERT SCHEMAS & TYPES ──────────────────────────────────────────────

export const insertIngredientSchema = createInsertSchema(ingredientsTable).omit({ id: true });
export type InsertIngredient = z.infer<typeof insertIngredientSchema>;
export type Ingredient = typeof ingredientsTable.$inferSelect;

export const insertNutritionSchema = createInsertSchema(nutritionTable).omit({ id: true });
export type InsertNutrition = z.infer<typeof insertNutritionSchema>;
export type Nutrition = typeof nutritionTable.$inferSelect;

export type UsdaFood = typeof usdaFoodsTable.$inferSelect;

export const insertSubstitutionSchema = createInsertSchema(substitutionsTable).omit({ id: true });
export type InsertSubstitution = z.infer<typeof insertSubstitutionSchema>;

export const insertFeedbackSchema = createInsertSchema(feedbackTable).omit({ id: true });
export type InsertFeedback = z.infer<typeof insertFeedbackSchema>;
export type Feedback = typeof feedbackTable.$inferSelect;

export const insertIngredientAliasSchema = createInsertSchema(ingredientAliasesTable).omit({ id: true });
export type InsertIngredientAlias = z.infer<typeof insertIngredientAliasSchema>;
export type IngredientAlias = typeof ingredientAliasesTable.$inferSelect;

export const insertIngredientRoleSchema = createInsertSchema(ingredientRolesTable).omit({ id: true });
export type InsertIngredientRole = z.infer<typeof insertIngredientRoleSchema>;
export type IngredientRole = typeof ingredientRolesTable.$inferSelect;
