// Safety catch for scripts that drop or wipe tables (drop.js, truncate.js, migrate.ts, push-force).
//
// They refuse to run unless ALLOW_DESTRUCTIVE=1 is set, and they print which database host they
// are about to touch. The point is to make wiping the production Neon DB a deliberate act,
// never something a copy-pasted command does by accident.
//
// Use it two ways:
//   import { assertDestructiveAllowed } from "./destructive-guard.mjs";   (inside a script)
//   node ./destructive-guard.mjs "drizzle push --force"                   (before a CLI command)

import { fileURLToPath } from "node:url";

/** Host part of a Postgres URL, so we can show the target without printing the password. */
export function databaseHost(url) {
  if (!url) return "(DATABASE_URL not set)";
  try {
    return new URL(url).host || "(unknown host)";
  } catch {
    return "(unparseable DATABASE_URL)";
  }
}

export function assertDestructiveAllowed(action) {
  const host = databaseHost(process.env.DATABASE_URL);
  if (process.env.ALLOW_DESTRUCTIVE !== "1") {
    console.error(
      `Refusing to run "${action}" against ${host}.\n` +
        "This permanently deletes data. If this is a dev database, re-run with ALLOW_DESTRUCTIVE=1.\n" +
        "Never run it against the production database.",
    );
    process.exit(1);
  }
  console.warn(`ALLOW_DESTRUCTIVE=1: running "${action}" against ${host}`);
}

// Run as a CLI: `node destructive-guard.mjs "<action>"`.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // Load the same root .env that drizzle.config.ts uses, so the message names the real target host.
  const { config } = await import("dotenv");
  config({ path: new URL("../../.env", import.meta.url), quiet: true });
  assertDestructiveAllowed(process.argv[2] || "destructive command");
}
