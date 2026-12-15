const { createClient } = require("@supabase/supabase-js");

let adminClient;

function env(name, fallback) {
  const value = process.env[name] || fallback;
  if (!value) throw new Error("server_configuration_missing");
  return value;
}

function supabaseAdmin() {
  if (adminClient) return adminClient;
  const url = env("SUPABASE_URL");
  const key = env("SUPABASE_SECRET_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY);
  adminClient = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
  });
  return adminClient;
}

function publishableKey() {
  return env("SUPABASE_PUBLISHABLE_KEY", process.env.SUPABASE_ANON_KEY);
}

function supabaseUrl() {
  return env("SUPABASE_URL").replace(/\/$/, "");
}

module.exports = { env, publishableKey, supabaseAdmin, supabaseUrl };
