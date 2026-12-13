/**
 * Recipe line → grams. Sources are tried in a fixed order, and every result says which
 * one it used and how sure it is:
 *
 *   exact     mass units (g, kg, oz, lb) or a package weight on the line ("1 (14 oz) can")
 *   data      a USDA household measure for this food, or exact volume maths from one
 *             (1 tbsp = 1/16 cup), or a reviewed table entry
 *   assumed   real data, but the line left something open (no size, a range, an
 *             ambiguous USDA measure); the note says what was assumed
 *   estimate  pinch/dash (no standard size) or a table entry nobody has reviewed yet
 *   unknown   no amount, or no data; grams is null and the note says why
 *
 * Nothing is guessed silently: anything not "exact" or "data" carries a note.
 * See docs/decisions/0002-gram-conversion-sources.md for why this order.
 */
import type { ParsedLine } from "./parse-line";
import { rankFoods, selectPortion, sizedPortions, tokens, USDA_PORTIONS, type FoodMatch, type PortionIndex, type UsdaFood } from "./portions";
import { DENSITY_TABLE, PIECE_TABLE, type DensityEntry, type PieceEntry } from "./tables";
import { unitInfo } from "./units";

export type Confidence = "exact" | "data" | "assumed" | "estimate" | "unknown";

export interface GramResult {
  grams: number | null;
  confidence: Confidence;
  /** Where the number came from, e.g. "USDA fdc 170000 'onions, raw': 1 medium = 110 g". */
  source: string | null;
  notes: string[];
  /** The USDA food used, when one was. */
  fdcId?: number;
  /**
   * The ingredient's database group looks wrong for its name (e.g. "cola" →
   * "baking chocolate"), so its nutrition is suspect too. See portions.ts rankFoods.
   */
  groupMismatch?: boolean;
}

export interface ConversionData {
  portions: PortionIndex;
  density: DensityEntry[];
  pieces: PieceEntry[];
}

export const DEFAULT_DATA: ConversionData = { portions: USDA_PORTIONS, density: DENSITY_TABLE, pieces: PIECE_TABLE };

const RANK: Confidence[] = ["exact", "data", "assumed", "estimate", "unknown"];
/** The less sure of two confidences. */
function weaker(a: Confidence, b: Confidence): Confidence {
  return RANK[Math.max(RANK.indexOf(a), RANK.indexOf(b))];
}

/** No standard exists; these are labelled estimates. 1 pinch = 1/16 tsp, 1 dash = 1/8 tsp. */
const VAGUE_IN_TSP: Record<string, number> = { pinch: 1 / 16, dash: 1 / 8 };

/** Grams for ONE unit of the line (quantity is applied by toGrams). */
interface PerUnit {
  grams: number;
  confidence: Confidence;
  source: string;
  notes: string[];
  fdcId?: number;
  groupMismatch?: boolean;
}

function describe(food: UsdaFood): string {
  return `USDA fdc ${food.fdcId} '${food.description}'`;
}

function tableMatches(entryName: string, name: string, group: string | null): boolean {
  const key = tokens(entryName).join(" ");
  return key === tokens(name).join(" ") || (group !== null && key === tokens(group).join(" "));
}

function fromTable(entry: DensityEntry | PieceEntry, grams: number, what: string, notes: string[]): PerUnit {
  return {
    grams,
    confidence: entry.needs_review ? "estimate" : "data",
    source: `reviewed table: ${what} (${entry.source})`,
    notes: entry.needs_review ? [...notes, "table entry not reviewed yet"] : notes,
  };
}

/** A USDA measure as a PerUnit, with an assumption note when the measure was ambiguous. */
function fromPortion(food: UsdaFood, label: string, grams: number, assumption: string | undefined, notes: string[]): PerUnit {
  return {
    grams,
    confidence: assumption ? "assumed" : "data",
    source: `${describe(food)}: ${label}`,
    notes: assumption ? [...notes, assumption] : notes,
    fdcId: food.fdcId,
  };
}

const VOLUME_UNITS = ["cup", "tbsp", "tsp", "fl_oz", "quart", "pint", "liter", "cubic_inch"];

/** Same unit on this food, else another volume measure on it scaled exactly. */
function volumeOnFood(food: UsdaFood, unit: string, prep: string | null, notes: string[]): PerUnit | null {
  const ml = unitInfo(unit)!.factor!;
  const same = selectPortion(food, unit === "l" ? "liter" : unit, { preparation: prep });
  if (same) {
    const q = same.portion.qualifier ? ` ${same.portion.qualifier}` : "";
    return fromPortion(food, `1 ${unit}${q} = ${same.portion.grams} g`, same.portion.grams, same.assumption, notes);
  }
  for (const other of VOLUME_UNITS) {
    const choice = selectPortion(food, other, { preparation: prep });
    if (!choice) continue;
    const otherMl = unitInfo(other === "liter" ? "l" : other)!.factor!;
    const q = choice.portion.qualifier ? ` ${choice.portion.qualifier}` : "";
    const label = `scaled from 1 ${other}${q} = ${choice.portion.grams} g`;
    return fromPortion(food, label, (choice.portion.grams * ml) / otherMl, choice.assumption, notes);
  }
  return null;
}

/** Last resort: a different food from the same match list. Always "assumed". */
function fromOtherFood(top: UsdaFood, per: PerUnit): PerUnit {
  return {
    ...per,
    confidence: weaker(per.confidence, "assumed"),
    notes: [...per.notes, `${describe(top)} has no such measure; used a similar USDA food instead`],
  };
}

function matchNotes(match: FoodMatch, name: string, group: string | null): string[] {
  if (match.groupWarning) return [match.groupWarning];
  return match.inGroup ? [] : [`matched USDA food by name; '${group ?? name}' has no USDA measures of its own`];
}

/** A suspect group caps confidence at "assumed" and marks the result. */
function flagGroup<T extends PerUnit | { unknown: string } | null>(match: FoodMatch | null, per: T): T {
  if (!match?.groupWarning || per === null || "unknown" in per) return per;
  return { ...per, confidence: weaker(per.confidence, "assumed"), groupMismatch: true };
}

function volumePerUnit(name: string, group: string | null, unit: string, prep: string | null, data: ConversionData): PerUnit | null {
  const match = rankFoods(name, group, data.portions);
  return flagGroup(match, volumeFromMatch(match, name, group, unit, prep, data));
}

function volumeFromMatch(match: FoodMatch | null, name: string, group: string | null, unit: string, prep: string | null, data: ConversionData): PerUnit | null {
  const notes = match ? matchNotes(match, name, group) : [];
  const [top, ...others] = match?.foods ?? [];

  // 1. The best matching USDA food: same unit, or another volume scaled exactly.
  const onTop = top ? volumeOnFood(top, unit, prep, notes) : null;
  if (onTop) return onTop;
  // 2. Reviewed density table.
  const entry = data.density.find((e) => tableMatches(e.ingredient, name, group));
  if (entry) return fromTable(entry, (entry.gramsPerCup * unitInfo(unit)!.factor!) / unitInfo("cup")!.factor!, `1 cup ${entry.ingredient} = ${entry.gramsPerCup} g`, notes);
  // 3. An equally good USDA match that does have a volume measure.
  for (const food of others) {
    const per = volumeOnFood(food, unit, prep, notes);
    if (per) return fromOtherFood(top, per);
  }
  return null;
}

const SIZE_PREFERENCE = ["medium", "large", "small", "extra large", "jumbo"];

function countPerUnit(name: string, group: string | null, unit: string, size: string | undefined, prep: string | null, data: ConversionData): PerUnit | { unknown: string } {
  const match = rankFoods(name, group, data.portions);
  return flagGroup(match, countFromMatch(match, name, group, unit, size, prep, data));
}

function countFromMatch(
  match: FoodMatch | null,
  name: string,
  group: string | null,
  unit: string,
  size: string | undefined,
  prep: string | null,
  data: ConversionData,
): PerUnit | { unknown: string } {
  const notes = match ? matchNotes(match, name, group) : [];
  const [top, ...others] = match?.foods ?? [];
  const exactOn = (food: UsdaFood): PerUnit | null => {
    const choice = selectPortion(food, unit, { size, preparation: prep });
    if (!choice) return null;
    const q = choice.portion.qualifier ? ` ${choice.portion.qualifier}` : "";
    return fromPortion(food, `1 ${size ? `${size} ` : ""}${unit}${q} = ${choice.portion.grams} g`, choice.portion.grams, choice.assumption, notes);
  };

  // 1. The best matching USDA food has this exact unit (and size, if given).
  const onTop = top ? exactOn(top) : null;
  if (onTop) return onTop;
  // 2. Reviewed piece-weight table.
  const entry = data.pieces.find((e) => e.unit === unit && (e.size ?? undefined) === size && tableMatches(e.ingredient, name, group));
  if (entry) return fromTable(entry, entry.grams, `1 ${size ? `${size} ` : ""}${unit} ${entry.ingredient} = ${entry.grams} g`, notes);
  // 3. No size on the line, but USDA weighs the food by size: use medium (or the
  //    nearest size USDA has) and say so.
  if (top && !size) {
    const sized = sizedPortions(top, unit);
    const pick = SIZE_PREFERENCE.map((s) => sized.find((p) => p.size === s)).find(Boolean);
    if (pick) {
      const options = sized.map((p) => `${p.size} ${p.grams} g`).join(", ");
      return {
        grams: pick.grams,
        confidence: "assumed",
        source: `${describe(top)}: 1 ${pick.size} = ${pick.grams} g`,
        notes: [...notes, `size not given; used ${pick.size} (USDA: ${options})`],
        fdcId: top.fdcId,
      };
    }
  }
  // 4. An equally good USDA match with this exact unit.
  for (const food of others) {
    const per = exactOn(food);
    if (per) return fromOtherFood(top, per);
  }
  if (!top) return { unknown: `no USDA measures for '${name}'` };
  return { unknown: `USDA has no ${size ? `${size} ` : ""}${unit} weight for ${describe(top)}` };
}

/**
 * Convert one parsed line to grams.
 * @param group the ingredient's name in our database (what its nutrition is stored
 *   under, e.g. "sugar" for "brown sugar"), or null if it didn't resolve. The USDA food
 *   is picked inside that group, so grams and nutrition describe the same food.
 */
export function toGrams(line: ParsedLine, group: string | null, data: ConversionData = DEFAULT_DATA): GramResult {
  const name = line.ingredient;
  if (line.quantity === null) {
    return { grams: null, confidence: "unknown", source: null, notes: ["no amount given"] };
  }

  let quantity = line.quantity;
  let confidence: Confidence = "exact";
  const notes: string[] = [];
  if (line.quantityMax !== undefined) {
    quantity = (line.quantity + line.quantityMax) / 2;
    confidence = "assumed";
    notes.push(`range ${line.quantity}–${line.quantityMax}; used the middle, ${quantity}`);
  }

  // A package weight beats the package unit: "2 (14 oz) cans" = 28 oz.
  if (line.packageSize) {
    const per = line.packageSize.quantity * unitInfo(line.packageSize.unit)!.factor!;
    return {
      grams: round(quantity * per),
      confidence,
      source: `package size on the line: ${line.packageSize.quantity} ${line.packageSize.unit} each`,
      notes,
    };
  }

  const unit = line.unit ?? "piece";
  const info = unitInfo(unit);
  if (!info) {
    return { grams: null, confidence: "unknown", source: null, notes: [...notes, `unknown unit '${unit}'`] };
  }

  if (info.kind === "mass") {
    return { grams: round(quantity * info.factor!), confidence, source: `mass unit (1 ${unit} = ${info.factor} g)`, notes };
  }

  let per: PerUnit | { unknown: string } | null;
  if (info.kind === "volume") {
    per = volumePerUnit(name, group, unit, line.preparation, data) ?? { unknown: `no USDA or table volume weight for '${name}'` };
  } else if (info.kind === "count") {
    per = countPerUnit(name, group, unit, line.size, line.preparation, data);
  } else {
    const tsp = VAGUE_IN_TSP[unit];
    if (tsp === undefined) return { grams: null, confidence: "unknown", source: null, notes: [...notes, `'${unit}' has no standard size`] };
    const perTsp = volumePerUnit(name, group, "tsp", line.preparation, data);
    per = perTsp
      ? {
          ...perTsp,
          grams: perTsp.grams * tsp,
          confidence: "estimate",
          notes: [...perTsp.notes, `a ${unit} has no standard size; counted as 1/${1 / tsp} tsp`],
        }
      : { unknown: `no teaspoon weight for '${name}' to size a ${unit}` };
  }

  if ("unknown" in per) {
    return { grams: null, confidence: "unknown", source: null, notes: [...notes, per.unknown] };
  }
  return {
    grams: round(quantity * per.grams),
    confidence: weaker(confidence, per.confidence),
    source: per.source,
    notes: [...notes, ...per.notes],
    ...(per.fdcId !== undefined ? { fdcId: per.fdcId } : {}),
    ...(per.groupMismatch ? { groupMismatch: true } : {}),
  };
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}
