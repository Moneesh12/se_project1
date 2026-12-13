/** VitalSub API � General-purpose ingredient substitution engine. */

export interface HealthStatus {
  /** "ok" when every dependency is up, "degraded" otherwise */
  status: string;
  db?: "ok" | "down";
  dbLatencyMs?: number;
}
