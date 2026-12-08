import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

function isPrivilegedSupabaseKey(value: string) {
  if (/^sb_secret_/i.test(value)) return true;
  const parts = value.split(".");
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { role?: unknown };
    return payload.role === "service_role" || payload.role === "supabase_admin";
  } catch {
    return false;
  }
}

export default defineConfig(({ mode }) => {
  const configuredFileEnv = loadEnv(mode, process.cwd(), "");
  const configuredEnv = { ...configuredFileEnv, ...process.env };
  for (const [name, rawValue] of Object.entries(configuredEnv)) {
    if (!name.startsWith("VITE_") || !/(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|JWT|SERVICE[_-]?ROLE|SUPABASE[_-]?ADMIN)/i.test(name) || typeof rawValue !== "string" || !rawValue.trim()) continue;
    const isPublicSupabaseKey = name === "VITE_SUPABASE_ANON_KEY";
    const nameLooksPrivileged = /(?:SECRET|SERVICE[_-]?ROLE|SUPABASE[_-]?ADMIN|PRIVATE|PASSWORD|CREDENTIAL)/i.test(name);
    const unexpectedSupabaseCredential = name.startsWith("VITE_SUPABASE_") && !isPublicSupabaseKey;
    if (nameLooksPrivileged || unexpectedSupabaseCredential || isPrivilegedSupabaseKey(rawValue.trim())) {
      throw new Error("Refusing to bundle a privileged or unexpected credential in a VITE_* variable. Use only the public VITE_SUPABASE_ANON_KEY in browser builds.");
    }
  }
  return { plugins: [react()] };
});
