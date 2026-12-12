// Runs before `pnpm dev` (the "predev" script). Plain Node, so it works on Windows, macOS and Linux.
//
// It checks two things that otherwise fail with confusing errors:
//   1. `.env` exists (tsx is started with --env-file=.env, which crashes if the file is missing).
//   2. The API port is free (a stale dev server left running is the usual cause of EADDRINUSE).
//
// We deliberately don't kill whatever holds the port: it might not be ours. We print how to find it instead.

import { existsSync, readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envPath = path.join(serverDir, ".env");

if (!existsSync(envPath)) {
  console.error(
    "Missing artifacts/api-server/.env.\n" +
      "Copy artifacts/api-server/.env.example to .env and fill in the values.",
  );
  process.exit(1);
}

// PORT can come from the shell or from .env; same default as src/index.ts.
function readPortFromEnvFile(file) {
  const match = readFileSync(file, "utf8").match(/^\s*PORT\s*=\s*["']?(\d+)/m);
  return match ? match[1] : undefined;
}

const port = Number(process.env.PORT || readPortFromEnvFile(envPath) || 4000);

function findProcessHint(p) {
  return process.platform === "win32"
    ? `  netstat -ano | findstr :${p}      (last column is the PID)\n  Stop-Process -Id <PID>`
    : `  lsof -i :${p}\n  kill <PID>`;
}

const probe = net.createServer();
probe.once("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(
      `Port ${port} is already in use (often an old api-server still running).\n` +
        `Find and stop it with:\n${findProcessHint(port)}\n` +
        "or set a different PORT in artifacts/api-server/.env.",
    );
    process.exit(1);
  }
  throw err;
});
// Listen the same way Express does (all interfaces), so we detect the same conflict it would hit.
probe.listen(port, () => probe.close(() => process.exit(0)));
