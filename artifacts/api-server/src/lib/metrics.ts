import client from "@prometheus-io/client";

/**
 * Prometheus metrics, served at GET /metrics.
 * Brand-cache hit rate = hits / (hits + misses) of brand_cache_lookups_total.
 */
export const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry });

export const httpRequestDuration = new client.Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request latency by route",
  labelNames: ["method", "route", "status"] as const,
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30],
  registers: [registry],
});

export const pipelineStageDuration = new client.Histogram({
  name: "pipeline_stage_duration_seconds",
  help: "Time spent in each stage of /analyze-recipe (summed over the recipe's ingredients)",
  labelNames: ["stage"] as const,
  buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
  registers: [registry],
});

export const llmFallbackRequests = new client.Counter({
  name: "llm_fallback_requests_total",
  help: "LLM fallback calls by outcome (success, non_food, invalid, empty, error, skipped_no_key)",
  labelNames: ["outcome"] as const,
  registers: [registry],
});

export const llmErrors = new client.Counter({
  name: "llm_errors_total",
  help: "LLM fallback errors by reason (timeout, auth, rate_limit, other)",
  labelNames: ["reason"] as const,
  registers: [registry],
});

export const brandCacheLookups = new client.Counter({
  name: "brand_cache_lookups_total",
  help: "Brand cache lookups by result (hit, miss)",
  labelNames: ["result"] as const,
  registers: [registry],
});

export const externalCallDuration = new client.Histogram({
  name: "external_call_duration_seconds",
  help: "Calls to outside services (openfoodfacts, llm) by outcome",
  labelNames: ["service", "outcome"] as const,
  buckets: [0.1, 0.25, 0.5, 1, 2, 5, 10, 20],
  registers: [registry],
});

export const recipeParses = new client.Counter({
  name: "recipe_parses_total",
  help: "Recipe text parses by parser (llm, llm_cached, rules) and why the rules parser was used (none, no_llm, too_long, invalid, error)",
  labelNames: ["parser", "fallback"] as const,
  registers: [registry],
});
