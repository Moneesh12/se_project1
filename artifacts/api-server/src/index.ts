import app from "./app";
import { logger } from "./lib/logger";
import { warmSubstitutionCaches } from "./services/substitution-engine";
import { getFlavorProfile } from "./services/flavor-engine";

const rawPort = process.env["PORT"] || "4000";
const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  logger.error(`Invalid PORT value: "${rawPort}", falling back to 4000`);
}

const finalPort = Number.isNaN(port) || port <= 0 ? 4000 : port;

const server = app.listen(finalPort, () => {
  logger.info({ port: finalPort, pid: process.pid }, "Server listening");

  // Load the ingredient catalog and FlavorDB now, so the first user request doesn't pay for it.
  // Failures are logged, not fatal: both load again on demand.
  warmSubstitutionCaches()
    .then((count) => logger.info({ ingredients: count }, "Ingredient catalog loaded"))
    .catch((err) => logger.warn({ err }, "Ingredient catalog warm-up failed; will load on first request"));
  getFlavorProfile("sugar").catch((err) => logger.warn({ err }, "FlavorDB warm-up failed"));
});

server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    logger.fatal(`Port ${finalPort} is already in use. Stop the old process and retry.`);
  } else {
    logger.fatal({ err }, "Server startup error");
  }
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  logger.error({ err: reason }, "Unhandled rejection");
});

process.on("uncaughtException", (err) => {
  logger.error({ err }, "Uncaught exception");
});
