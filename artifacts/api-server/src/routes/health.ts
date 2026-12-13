import { Router, type IRouter } from "express";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { HealthCheckResponse } from "@workspace/api-zod";

const router: IRouter = Router();
const DB_CHECK_TIMEOUT_MS = 3_000;

/**
 * Health check. `status` stays "ok" / "degraded" so existing callers keep working;
 * `db` says whether Postgres answered a `SELECT 1` within 3 s. Returns 503 when the
 * DB is down, so Render (or an uptime monitor) can see the outage.
 */
router.get("/healthz", async (_req, res) => {
  const started = performance.now();
  let dbOk = false;
  if (db) {
    try {
      await Promise.race([
        db.execute(sql`SELECT 1`),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), DB_CHECK_TIMEOUT_MS)),
      ]);
      dbOk = true;
    } catch {
      dbOk = false;
    }
  }
  const data = HealthCheckResponse.parse({
    status: dbOk ? "ok" : "degraded",
    db: dbOk ? "ok" : "down",
    dbLatencyMs: Math.round(performance.now() - started),
  });
  res.status(dbOk ? 200 : 503).json(data);
});

export default router;
