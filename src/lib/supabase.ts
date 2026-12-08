import { createClient } from "@supabase/supabase-js";

// The browser may use only a publishable/anon key. Never put a service_role/secret
// key in frontend code or a VITE_* variable. Requiring explicit configuration keeps
// local builds and previews from silently writing to the production project.
const url = typeof import.meta.env.VITE_SUPABASE_URL === "string"
  ? import.meta.env.VITE_SUPABASE_URL.trim()
  : "";
const publishableKey = typeof import.meta.env.VITE_SUPABASE_ANON_KEY === "string"
  ? import.meta.env.VITE_SUPABASE_ANON_KEY.trim()
  : "";

export const isSupabaseConfigured = Boolean(url && publishableKey);
export const supabase = isSupabaseConfigured
  ? createClient(url, publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        flowType: "pkce"
      }
    })
  : null;
