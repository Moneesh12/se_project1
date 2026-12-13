/**
 * A short, readable name for a USDA food, for substitute cards:
 *   "Milk, nonfat, fluid, with added vitamin A …"   → "nonfat milk"
 *   "Cheese, cheddar, reduced fat"                   → "reduced fat cheddar cheese"
 *   "Beef, ground, 95% lean meat / 5% fat, raw"      → "ground beef (95% lean meat / 5% fat)"
 *   "Egg, white, raw, fresh"                         → "egg white"
 *   "Snacks, potato chips, plain, salted"            → "potato chips"
 *
 * USDA writes "Food, kind, details". We say "kind food", keep details that change what
 * the food is (nonfat, reduced sodium, 95% lean), and drop the rest (raw, fluid, with
 * added vitamin D). Pure string rules; see display-name.test.ts for the cases.
 */
import { isNeutral, tokens } from "../matching/food-text";

/** First parts that only say what shelf the food is on. */
const SHELF_HEADS = new Set([
  "beverages", "beverage", "snacks", "candies", "spices", "sweeteners", "nuts", "seeds", "cereals",
  "cereals ready-to-eat", "alcoholic beverage", "alcoholic beverages", "game meat", "sweetener",
]);

/** Parts that describe processing or grading, never the food a cook means. */
const NOISE = /broiler|fryer|all grades|separable|meat only|composite|commercially prepared|ready-to-|shelf stable|retail|tabletop|mature seeds|unprepared|as purchased|includes|made from|prepared with|household|^for baking$/i;

/** Second parts that are a piece of the food, said after it: "egg white", "chicken breast". */
const PIECES = new Set(["white", "yolk", "breast", "thigh", "leg", "wing", "drumstick", "loin", "tenderloin", "chop"]);

/** Words in a later part that change what the food is, so the name keeps them. */
const QUALIFIERS = new Set([
  "nonfat", "lowfat", "low-fat", "fat-free", "reduced", "light", "lite", "low", "skim", "lean",
  "unsweetened", "sugar-free", "diet", "whole-wheat", "whole-grain", "part-skim", "greek", "no",
]);

const cleanParts = (description: string) =>
  description
    .replace(/\([^)]*\)/g, " ")
    .split(",")
    .map((p) => p.replace(/\s+/g, " ").trim().toLowerCase())
    .filter(Boolean);

const allNeutral = (part: string) => tokens(part).every(isNeutral);
const isQualifier = (part: string) => /%/.test(part) || tokens(part).some((t) => QUALIFIERS.has(t));
/** "with added vitamin D", "without salt", "fortified with …": details, never the name. */
const isAside = (part: string) => /^(with|without|fortified|added)\b/.test(part);

export function displayName(description: string): string {
  const all = cleanParts(description);
  if (!all.length) return description.toLowerCase();
  // "Soy sauce made from soy and wheat" names soy sauce; the rest is how it's made.
  const first = all[0].replace(/\s+made from .*$/, "");
  let parts = [first, ...all.slice(1).filter((p) => !NOISE.test(p) && !isAside(p))];

  // "Snacks, potato chips" → "potato chips"; "Beverages, carbonated, cola" → "cola".
  if (parts.length > 1 && SHELF_HEADS.has(parts[0])) parts = parts.slice(1);
  // "herbal extract powder from stevia leaf" → "stevia leaf".
  // "contains sugar and sucralose" → "sugar and sucralose".
  parts = parts.map((p) => p.replace(/^.*\bfrom\s+/, "").replace(/^contains\s+/, ""));
  while (parts.length > 1 && allNeutral(parts[0])) parts = parts.slice(1);
  const leading: string[] = [];
  // "Beverages, carbonated, low calorie, cola" → the food is cola; "low calorie" describes it.
  while (parts.length > 1 && isQualifier(parts[0])) leading.push(parts.shift()!);
  const [head, ...rest] = parts;

  // The kind: the first later part that says something ("raw" and "fluid" don't).
  const kindIndex = rest.findIndex((p) => !allNeutral(p));
  let kind = kindIndex >= 0 ? rest[kindIndex] : null;
  const details = [...leading, ...rest.slice(kindIndex + 1).filter((p) => !allNeutral(p) && isQualifier(p))];
  // "Jellies, reduced sugar": the kind is a qualifier, so it goes in front with the others.
  if (kind && isQualifier(kind) && !/%/.test(kind)) {
    details.unshift(kind);
    kind = null;
  }

  let name = head;
  if (kind) name = PIECES.has(kind) ? `${head} ${kind}` : `${kind} ${head}`;

  // Percentages read better in brackets: "ground beef (95% lean meat / 5% fat)".
  const numeric = details.filter((d) => /%/.test(d));
  const words = details.filter((d) => !/%/.test(d));
  if (words.length) name = `${words.join(" ")} ${name}`;
  if (numeric.length) name = `${name} (${numeric.join(", ")})`;
  return name.replace(/\s+/g, " ").trim();
}
