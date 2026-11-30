import "server-only";
import { headers } from "next/headers";

// A fixed window per visitor IP, in memory. Enough to stop one script from flooding the request
// form (each request saves a row and sends an email to whatever address it names).
// Each server copy counts on its own, so with N copies the real limit is up to N times this.
// Settings: SUBMIT_LIMIT / SUBMIT_WINDOW_S (src/lib/settings.ts).

const windows = new Map<string, { start: number; count: number }>();

/** true if this visitor may go ahead; counts the attempt. */
export function allow(bucket: string, key: string, limit: number, windowMs: number): boolean {
  const id = `${bucket}:${key}`;
  const now = Date.now();
  const w = windows.get(id);
  if (!w || now - w.start >= windowMs) {
    windows.set(id, { start: now, count: 1 });
    if (windows.size > 50_000) sweep(now, windowMs);
    return true;
  }
  w.count += 1;
  return w.count <= limit;
}

function sweep(now: number, windowMs: number) {
  for (const [id, w] of windows) if (now - w.start >= windowMs) windows.delete(id);
}

// Who the visitor is. Each proxy appends the address it saw to X-Forwarded-For, so the right-most
// PUBLIC entry is the one our own load balancer added; entries further left came from the visitor
// and can be made up.
const PRIVATE = /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd][0-9a-f]{2}:|fe80:|::ffff:(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.))/i;

/** The right-most public address in an X-Forwarded-For chain; the right-most entry if all are private (local runs). */
export function addressFromForwarded(xff: string | undefined | null): string | null {
  const hops = (xff ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  for (let i = hops.length - 1; i >= 0; i--) if (!PRIVATE.test(hops[i])) return hops[i];
  return hops[hops.length - 1] ?? null;
}

/** The visitor's IP for the current request (server actions and route handlers). */
export async function visitorIp(): Promise<string> {
  const h = await headers();
  return addressFromForwarded(h.get("x-forwarded-for")) ?? h.get("x-real-ip")?.trim() ?? "unknown";
}
