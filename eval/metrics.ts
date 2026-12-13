/**
 * Pure helpers for the eval harness: label matching, role checks and ranking metrics.
 * No database or engine imports here, so these can be unit-tested on their own.
 */

export interface GoldItem {
  ingredient: string;
  role: string;
  acceptable: string[];
  unacceptable: string[];
  notes?: string;
  needs_review?: boolean;
}

// ─── LABEL MATCHING ─────────────────────────────────────────────────────────

function singular(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.endsWith("oes")) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss") && !word.endsWith("us")) return word.slice(0, -1);
  return word;
}

export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map(singular);
}

/**
 * A substitute matches a label when every word of the label appears in the
 * substitute's name. So "almond milk" matches "almond milk, unsweetened", but
 * "turkey bacon" does NOT match plain "turkey". Plurals are ignored.
 */
export function matchesLabel(substituteName: string, label: string): boolean {
  const have = new Set(tokens(substituteName));
  const need = tokens(label);
  return need.length > 0 && need.every((t) => have.has(t));
}

export function matchesAny(substituteName: string, labels: string[]): boolean {
  return labels.some((label) => matchesLabel(substituteName, label));
}

/** Unacceptable wins: a substitute that matches both lists is not relevant. */
export function isRelevant(substituteName: string, item: GoldItem): boolean {
  return matchesAny(substituteName, item.acceptable) && !matchesAny(substituteName, item.unacceptable);
}

// ─── ROLE CHECK ─────────────────────────────────────────────────────────────

/**
 * The eval's own role guess for a substitute name. Deliberately separate from the
 * engine's inferRole(), so we don't grade the engine's role logic with itself.
 * Order matters: "rice milk" is dairy, "almond butter" is fat.
 */
export function evalRole(name: string): string {
  const t = name.toLowerCase();
  if (/(milk|cream|yogurt|yoghurt|kefir|cheese|ricotta|cottage|neufchatel|half and half|creamer|whey)/.test(t)) return "dairy";
  if (/(butter|oil|ghee|margarine|shortening|lard|tallow|mayonnaise|mayo|spread|dressing|grease)/.test(t)) return "fat";
  if (/(stevia|monk fruit|erythritol|xylitol|allulose|sucralose|aspartame|sweetener|sugar|honey|syrup|molasses|agave|jam|jelly|candy|chocolate|cola|soda)/.test(t)) return "sweetener";
  if (/(flour|starch|arrowroot|tapioca|bread|pasta|noodle|rice|cracker|tortilla|wrap|oat|quinoa|couscous|bulgur|barley|crouton|panko|xanthan|spaghetti)/.test(t)) return "thickener";
  if (/(salt|soy sauce|vinegar|seasoning|spice|herb|pepper|garlic|onion powder|ketchup|mustard|sauce|aminos|bouillon|broth|stock|thyme|oregano|basil|cumin|paprika|lemon|lime|caper)/.test(t)) return "seasoning";
  return "other";
}

/** Fat and dairy are interchangeable in many recipes (butter ↔ yogurt), as in the engine. */
export function rolesCompatible(goldRole: string, subRole: string): boolean {
  if (goldRole === "other") return true; // no role check: rely on the unacceptable list
  if (goldRole === subRole) return true;
  const pair = new Set([goldRole, subRole]);
  return pair.has("fat") && pair.has("dairy");
}

export interface SwapCheckInput {
  name: string;
  sugar?: number | null;
}

/** Why a top-3 substitute counts as a bad swap, or null if it's fine. */
export function badSwapReason(
  sub: SwapCheckInput,
  item: GoldItem,
  originalSugar: number | null | undefined,
): string | null {
  if (matchesAny(sub.name, item.unacceptable)) return "unacceptable";
  if (isRelevant(sub.name, item)) return null; // a labelled-good swap is never bad
  if (!rolesCompatible(item.role, evalRole(sub.name))) return "role_change";
  if (item.role === "sweetener" && (sub.sugar ?? 0) > (originalSugar ?? 0) + 1) return "more_sugar";
  return null;
}

// ─── RANKING METRICS ────────────────────────────────────────────────────────

/** 1 if any of the first k results is relevant, else 0. */
export function hitAtK(relevance: number[], k: number): number {
  return relevance.slice(0, k).some((r) => r > 0) ? 1 : 0;
}

/** 1 / rank of the first relevant result (0 if none). */
export function reciprocalRank(relevance: number[]): number {
  const idx = relevance.findIndex((r) => r > 0);
  return idx === -1 ? 0 : 1 / (idx + 1);
}

/**
 * nDCG@k with binary relevance. The ideal ranking puts min(k, number of
 * acceptable labels) relevant items first.
 */
export function ndcgAtK(relevance: number[], k: number, relevantCount: number): number {
  const dcg = relevance.slice(0, k).reduce((sum, r, i) => sum + r / Math.log2(i + 2), 0);
  const idealHits = Math.min(k, relevantCount);
  let idcg = 0;
  for (let i = 0; i < idealHits; i++) idcg += 1 / Math.log2(i + 2);
  return idcg === 0 ? 0 : dcg / idcg;
}

/** Nearest-rank percentile (p in 0..100). */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

export function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
}
