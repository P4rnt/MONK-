import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createIsolatedE2eProcessEnv } from "./e2e-env.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const inheritedMeasurementId = process.env.VITE_GA4_MEASUREMENT_ID ?? "";
const env = createIsolatedE2eProcessEnv();
const command = process.argv[2];
if (command === "test") {
  // Live-site E2E assertions may check the public measurement ID, but builds and
  // browser requests remain isolated from analytics and production Supabase.
  env.MONK_E2E_EXPECTED_GA4_MEASUREMENT_ID = env.MONK_BASE_URL
    ? inheritedMeasurementId
    : env.VITE_GA4_MEASUREMENT_ID;
}
const extraArgs = process.argv.slice(3);

function run(cliPath, args) {
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd: root,
    env,
    stdio: "inherit",
  });
  if (result.error) {
    console.error(result.error.message);
    return 1;
  }
  return result.status ?? 1;
}

function buildIsolatedE2eBundle() {
  const tsc = "node_modules/typescript/bin/tsc";
  const vite = "node_modules/vite/bin/vite.js";
  const typeStatus = run(tsc, ["-b"]);
  if (typeStatus !== 0) return typeStatus;
  return run(vite, ["build", "--mode", "e2e", "--outDir", ".e2e-dist"]);
}

if (command === "build") {
  process.exitCode = buildIsolatedE2eBundle();
} else if (command === "test") {
  const buildStatus = buildIsolatedE2eBundle();
  if (buildStatus !== 0) process.exitCode = buildStatus;
  else process.exitCode = run("node_modules/@playwright/test/cli.js", ["test", ...extraArgs]);
} else {
  console.error("Usage: node scripts/e2e.mjs <build|test> [Playwright arguments]");
  process.exitCode = 2;
}
