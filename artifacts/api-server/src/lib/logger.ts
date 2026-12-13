import pino from "pino";

/**
 * One JSON line per log event, so Render's log search (or any log tool) can filter
 * by field. Secrets are redacted before anything is written.
 */
export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  base: { service: "vitalsub-api" },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      'res.headers["set-cookie"]',
      "password",
      "*.password",
      "token",
      "*.token",
    ],
    censor: "[redacted]",
  },
});
