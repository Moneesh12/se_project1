/**
 * The two reviewed tables (src/data/density-table.json, src/data/piece-weights.json).
 * They are checked with Zod when the server starts, so an entry without a source or
 * with a non-positive weight fails loudly instead of producing wrong grams.
 */
import { z } from "zod";
import densityFile from "../../data/density-table.json";
import pieceFile from "../../data/piece-weights.json";

const source = z.string().min(10, "every entry needs a source");

export const DensityEntrySchema = z.object({
  ingredient: z.string().min(1),
  gramsPerCup: z.number().positive(),
  source,
  needs_review: z.boolean(),
});
export const PieceEntrySchema = z.object({
  ingredient: z.string().min(1),
  unit: z.string().min(1),
  size: z.string().optional(),
  grams: z.number().positive(),
  source,
  needs_review: z.boolean(),
});

export type DensityEntry = z.infer<typeof DensityEntrySchema>;
export type PieceEntry = z.infer<typeof PieceEntrySchema>;

export const DENSITY_TABLE: DensityEntry[] = z.array(DensityEntrySchema).parse(densityFile.entries);
export const PIECE_TABLE: PieceEntry[] = z.array(PieceEntrySchema).parse(pieceFile.entries);
