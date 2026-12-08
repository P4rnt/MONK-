import assert from "node:assert/strict";
import test from "node:test";
import { createIsolatedE2eProcessEnv, readIsolatedE2eEnv } from "../scripts/e2e-env.mjs";

test("checked-in E2E credentials point only at the reserved non-routable endpoint", () => {
  const values = readIsolatedE2eEnv();
  assert.equal(values.VITE_SUPABASE_URL, "https://monk-e2e.invalid");
  assert.equal(values.VITE_SUPABASE_ANON_KEY, "sb_publishable_e2e_only_not_a_real_key");
  assert.equal(values.VITE_GA4_MEASUREMENT_ID, "G-XXXXXXXXXX");
  assert.equal(values.VITE_TURNSTILE_SITE_KEY, "0x4AAAAAAGRN000000000000");
});

test("E2E child processes replace inherited VITE values and retain only the requested base URL", () => {
  const environment = createIsolatedE2eProcessEnv({
    PATH: process.env.PATH,
    MONK_BASE_URL: "https://preview.example.test",
    VITE_SUPABASE_URL: "https://production-project.supabase.co",
    VITE_SUPABASE_ANON_KEY: "production-public-key",
    VITE_GA4_MEASUREMENT_ID: "G-REAL0000000",
    VITE_CUSTOM_SECRET: "never-forward",
  });
  assert.equal(environment.VITE_SUPABASE_URL, "https://monk-e2e.invalid");
  assert.equal(environment.VITE_SUPABASE_ANON_KEY, "sb_publishable_e2e_only_not_a_real_key");
  assert.equal(environment.VITE_GA4_MEASUREMENT_ID, "G-XXXXXXXXXX");
  assert.equal(environment.VITE_CUSTOM_SECRET, undefined);
  assert.equal(environment.MONK_BASE_URL, "https://preview.example.test");
  assert.equal(environment.PATH, process.env.PATH);
});
