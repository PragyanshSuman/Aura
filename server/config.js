// Server settings, read from environment variables (or Cloudflare vars/secrets). Everything has
// a sensible default for the platform, so none are required.
//
//   AURA_QUOTA_MB          storage per account
//   AURA_MAX_FILE_MB       largest single book file kept on the server
//   AURA_MAX_VAULT_MB      largest encrypted library (notes, places, shelves), 48 by default
//   AURA_TOTAL_MB          stop accepting new books once the server holds this much (0 = no cap)
//   AURA_GOOGLE_CLIENT_ID  the Google OAuth client for "Sign in with Google" ("" turns it off)
//   AURA_ADMIN_TOKEN       turns on /api/admin for moving or backing up the server (24+ characters)
//   AURA_ORIGINS           other web addresses allowed to use this server, comma-separated
import { GOOGLE_CERTS } from "./google.js";

export const DEFAULT_GOOGLE_CLIENT_ID = "844785129079-992b555pmhqjfs1ima0q8j4a13quhbh7.apps.googleusercontent.com";

export const PLATFORM_DEFAULTS = {
  // Cloudflare's free plan: requests up to 100 MB and 10 GB of R2, so stay inside both.
  cloudflare: { quotaMb: 500, maxFileMb: 95, totalMb: 9000 },
  node: { quotaMb: 2048, maxFileMb: 200, totalMb: 0 },
};

export function configFrom(env = {}, platform = "node") {
  const d = PLATFORM_DEFAULTS[platform] || PLATFORM_DEFAULTS.node;
  const mb = (value, fallback) => Math.round((value !== undefined && value !== "" && !Number.isNaN(Number(value)) ? Number(value) : fallback) * 1024 * 1024);
  return {
    platform,
    quota: mb(env.AURA_QUOTA_MB, d.quotaMb),
    maxFile: mb(env.AURA_MAX_FILE_MB, d.maxFileMb),
    maxVault: mb(env.AURA_MAX_VAULT_MB, 48),
    totalCap: mb(env.AURA_TOTAL_MB, d.totalMb),
    googleClientId: String(env.AURA_GOOGLE_CLIENT_ID ?? DEFAULT_GOOGLE_CLIENT_ID).trim(),
    googleCertsUrl: env.AURA_GOOGLE_CERTS_URL || GOOGLE_CERTS,
    adminToken: String(env.AURA_ADMIN_TOKEN || ""),
    origins: String(env.AURA_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
  };
}
