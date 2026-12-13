import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { pinoHttp } from "pino-http";
import { logger } from "../lib/logger";
import { httpRequestDuration, registry } from "../lib/metrics";

/**
 * Structured request log: one JSON line per request with a request id, route,
 * status and duration. Reuses an incoming X-Request-Id (so a trace can span the
 * frontend and API) and echoes it back on the response.
 */
export const requestLogger = pinoHttp({
  logger,
  genReqId: (req, res) => {
    const incoming = req.headers["x-request-id"];
    const id = typeof incoming === "string" && /^[\w-]{1,64}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader("X-Request-Id", id);
    return id;
  },
  customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info"),
  // Keep each line small: no headers or bodies (recipes and passwords stay out of logs).
  serializers: {
    req: (req) => ({ id: req.id, method: req.method, url: req.url }),
    res: (res) => ({ statusCode: res.statusCode }),
  },
  autoLogging: { ignore: (req) => req.url === "/metrics" },
});

/**
 * Latency histogram per route. Uses the route pattern (/ingredients/:name), not the
 * raw URL, so the number of metric series stays small.
 */
export const httpMetrics: RequestHandler = (req, res, next) => {
  const end = httpRequestDuration.startTimer();
  res.on("finish", () => {
    const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : "unmatched";
    end({ method: req.method, route, status: String(res.statusCode) });
  });
  next();
};

/**
 * Prometheus scrape endpoint. If METRICS_TOKEN is set, a matching Bearer token
 * is required. In production without a token the endpoint is off (404), so the
 * numbers are never public by accident. Locally it is open for easy checking.
 */
export const metricsHandler: RequestHandler = async (req, res) => {
  const token = process.env.METRICS_TOKEN;
  if (!token && process.env.NODE_ENV === "production") {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (token && req.headers.authorization !== `Bearer ${token}`) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  res.setHeader("Content-Type", registry.contentType);
  res.send(await registry.metrics());
};
