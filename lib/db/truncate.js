import { config } from "dotenv";
import path from "path";
// __dirname doesn't exist in ES modules (this package is "type": "module"), so resolve from cwd like drop.js.
config({ path: path.resolve(process.cwd(), "../../.env") });
import pg from "pg";
import { assertDestructiveAllowed } from "./destructive-guard.mjs";

assertDestructiveAllowed("truncate substitution tables");

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
async function truncate() {
  const tables = ['ingredients', 'substitutions', 'nutrition', 'feedback', 'ingredient_aliases', 'ingredient_roles'];
  for (const table of tables) {
    try {
      await pool.query(`TRUNCATE TABLE ${table} CASCADE;`);
      console.log(`Truncated ${table}`);
    } catch (e) {
      console.log(`Failed to truncate ${table}: ${e.message}`);
    }
  }
  process.exit(0);
}
truncate();
