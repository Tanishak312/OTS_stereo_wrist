// Settings that aren't secrets, each with a default, so none of them has to be set.
// Secrets (Supabase, R2, Resend) are read where they're used (env.ts, preview.ts, email.ts).

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const settings = {
  /** Mark the admin session cookies Secure (HTTPS only). On by default; turn off only for plain http. */
  cookieSecure: process.env.COOKIE_SECURE !== "false",
  /** Admin portal: minutes without a page load before the admin must sign in again. */
  adminIdleMinutes: num(process.env.ADMIN_IDLE_MINUTES, 10),
  /** Request submissions allowed per visitor IP per window. */
  submitLimit: num(process.env.SUBMIT_LIMIT, 10),
  submitWindowMs: num(process.env.SUBMIT_WINDOW_S, 600) * 1000,
  /** How long the inventory (hours per environment / skill) is kept before asking Supabase again. */
  inventoryTtlMs: num(process.env.INVENTORY_TTL_S, 300) * 1000,
};
