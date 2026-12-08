import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const envFile = fileURLToPath(new URL("../.env.e2e", import.meta.url));
const requiredKeys = new Set([
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_ANON_KEY",
  "VITE_GA4_MEASUREMENT_ID",
  "VITE_TURNSTILE_SITE_KEY",
]);

export function readIsolatedE2eEnv() {
  const values = {};
  const source = readFileSync(envFile, "utf8");
  for (const [lineNumber, sourceLine] of source.split(/\r?\n/).entries()) {
    const line = sourceLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) throw new Error(`Invalid E2E environment line ${lineNumber + 1}.`);
    const [, name] = match;
    if (!requiredKeys.has(name)) throw new Error(`Unexpected E2E environment variable ${name}.`);
    if (Object.hasOwn(values, name)) throw new Error(`Duplicate E2E environment variable ${name}.`);
    let value = match[2].trim();
    if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values[name] = value;
  }

  for (const key of requiredKeys) {
    if (!values[key]) throw new Error(`Missing required E2E environment variable ${key}.`);
  }
  const endpoint = new URL(values.VITE_SUPABASE_URL);
  if (endpoint.protocol !== "https:" || endpoint.hostname !== "monk-e2e.invalid" || endpoint.pathname !== "/" || endpoint.search || endpoint.hash) {
    throw new Error("E2E Supabase URL must stay on the reserved https://monk-e2e.invalid endpoint.");
  }
  if (values.VITE_SUPABASE_ANON_KEY !== "sb_publishable_e2e_only_not_a_real_key") {
    throw new Error("E2E Supabase key must be the checked-in fake publishable key.");
  }
  if (values.VITE_GA4_MEASUREMENT_ID !== "G-XXXXXXXXXX") {
    throw new Error("E2E builds must not send analytics to a real Measurement ID.");
  }
  if (values.VITE_TURNSTILE_SITE_KEY !== "0x4AAAAAAGRN000000000000") {
    throw new Error("E2E builds must use the non-production Turnstile test key.");
  }
  return values;
}

export function createIsolatedE2eProcessEnv(base = process.env) {
  const environment = { ...base };
  for (const name of Object.keys(environment)) {
    if (name.startsWith("VITE_")) delete environment[name];
  }
  Object.assign(environment, readIsolatedE2eEnv());
  return environment;
}
