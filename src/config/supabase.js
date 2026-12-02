const { createClient } = require('@supabase/supabase-js');

let adminClient = null;
let publicClient = null;

function isConfigured() {
  return Boolean(
    process.env.SUPABASE_URL &&
    process.env.SUPABASE_ANON_KEY &&
    !process.env.SUPABASE_URL.includes('your-project-id')
  );
}

/**
 * Service-role client for trusted server operations (falls back to anon key if service role is omitted).
 * Lazy-initialized so serverless builds don't crash if env vars aren't loaded yet.
 */
function getSupabaseAdmin() {
  if (!isConfigured()) {
    throw new Error('Supabase environment variables are not configured. Copy .env.example to .env and add your Supabase keys.');
  }
  if (!adminClient) {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
    adminClient = createClient(process.env.SUPABASE_URL, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return adminClient;
}

/**
 * Anon client for verifying teacher auth tokens or returning public config to the browser.
 */
function getSupabasePublic() {
  if (!isConfigured()) {
    throw new Error('Supabase environment variables are not configured.');
  }
  if (!publicClient) {
    publicClient = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return publicClient;
}

module.exports = {
  isConfigured,
  getSupabaseAdmin,
  getSupabasePublic,
};
