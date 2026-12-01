import "server-only";
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { encodeKeyPath, encodeQuery, presignedGetQuery, signedGetHeaders } from "./r2-sign";
import { settings } from "./settings";

// The free-sample page of Head + wrist and UMI (src/app/sample/[access]).
//
// Files live in their own bucket (SAMPLE_R2_BUCKET, default "50-hours-free-ots-data"), and every
// sample page shows the WHOLE bucket (all its datasets, ~51 h on 2026-12-01), whichever setup the
// visitor requested it from. The browser never gets a key: after the sign-in check, the server lists
// the bucket and answers each preview / download with a short-lived presigned URL for that one file.
//
// SAMPLE_R2_* must be their own R2 API token, Object Read only, scoped to that ONE bucket: a
// presigned URL can only reach what its key can, so a key that can read no other bucket keeps every
// other bucket out of reach even if this code had a bug. Never NEXT_PUBLIC_.

const DEFAULT_ENDPOINT = "https://fba1fd7178f04a07c2c459f00a47a625.r2.cloudflarestorage.com";
const R2_HOST = /^[0-9a-f]{32}(\.(eu|fedramp))?\.r2\.cloudflarestorage\.com$/;
type Config = { origin: string; host: string; bucket: string; accessKeyId: string; secretAccessKey: string };

/** The sample bucket's settings, or the name of what's missing. Never echoes a value. */
export function sampleConfig(): { cfg: Config; error: null } | { cfg: null; error: string } {
  const endpoint = process.env.SAMPLE_R2_ENDPOINT?.trim() || DEFAULT_ENDPOINT;
  const bucket = process.env.SAMPLE_R2_BUCKET?.trim() || "50-hours-free-ots-data";
  const accessKeyId = process.env.SAMPLE_R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.SAMPLE_R2_SECRET_ACCESS_KEY?.trim();
  if (!accessKeyId || !secretAccessKey) return { cfg: null, error: "SAMPLE_R2_ACCESS_KEY_ID / SAMPLE_R2_SECRET_ACCESS_KEY are not set" };
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return { cfg: null, error: "SAMPLE_R2_ENDPOINT is not a URL" };
  }
  const local = url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost");
  if (!local && !(url.protocol === "https:" && R2_HOST.test(url.host))) {
    return { cfg: null, error: "SAMPLE_R2_ENDPOINT must be https://<account-id>.r2.cloudflarestorage.com" };
  }
  return { cfg: { origin: url.origin, host: url.host, bucket, accessKeyId, secretAccessKey }, error: null };
}

/**
 * Where the sign-in link points: SITE_URL (the app's own host, https://otsdata.awignhub.in; awign.com/ots
 * serves only the landing page, so /sample/... 404s there), else this request's own address.
 */
export async function siteUrl(): Promise<string> {
  const fixed = process.env.SITE_URL?.trim().replace(/\/+$/, "");
  if (fixed) return fixed;
  const { headers } = await import("next/headers");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3010";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  console.warn("[sample] SITE_URL is not set; the emailed link uses this request's host");
  return `${proto}://${host}`;
}

// ---------------------------------------------------------------- files

/**
 * One file of the sample. `section`: the dataset it belongs to (a known folder, see SECTIONS, else the
 * top folder); `episode`: the folder under the section ("" for a file at the section's top, e.g. its
 * README); `path`: where it sits inside the episode (e.g. "head/left.mp4").
 */
export type SampleFile = { key: string; section: string; episode: string; path: string; name: string; size: number; video: boolean };
export type SampleSection = { prefix: string; title: string; detail: string };

/**
 * The datasets in the sample bucket, as listed on 2026-12-01 (longest prefix wins). A folder added
 * later still shows, under its top folder's name; give it a line here for a friendly title.
 */
export const SECTIONS: SampleSection[] = [
  { prefix: "Residential/", title: "Head + wrist", detail: "Residential · head stereo + both wrists, synced" },
  { prefix: "Commercial/Stereo/", title: "Ego-centric stereo", detail: "Commercial · stereo video + MCAP" },
  { prefix: "Commercial/Gripper/", title: "UMI grippers", detail: "Commercial · one MCAP per clip" },
  { prefix: "Commercial/Mono, Ego + Wrist + Exo/", title: "Mono · ego + wrist + exo", detail: "Commercial · multi-camera, LeRobot format" },
];

export function sectionOf(key: string): SampleSection {
  const known = SECTIONS.filter((s) => key.startsWith(s.prefix)).sort((a, b) => b.prefix.length - a.prefix.length)[0];
  if (known) return known;
  const top = key.includes("/") ? key.slice(0, key.indexOf("/") + 1) : "";
  return { prefix: top, title: top.replace(/\/$/, "") || "Other files", detail: "" };
}

const xmlText = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp|#(\d+)|#x([0-9a-f]+));/gi, (_, name: string, dec?: string, hex?: string) =>
    dec ? String.fromCodePoint(Number(dec)) : hex ? String.fromCodePoint(parseInt(hex, 16)) : ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" } as Record<string, string>)[name.toLowerCase()],
  );

const LIST_TTL_MS = 5 * 60_000;
let listed: { at: number; files: SampleFile[] } | null = null;

async function listBucket(cfg: Config): Promise<SampleFile[]> {
  const path = `/${encodeKeyPath(cfg.bucket)}`;
  const files: SampleFile[] = [];
  let token: string | undefined;
  for (let page = 0; page < 50; page++) {
    const query: Record<string, string> = { "list-type": "2", "max-keys": "1000" };
    if (token) query["continuation-token"] = token;
    const res = await fetch(`${cfg.origin}${path}?${encodeQuery(query)}`, {
      headers: signedGetHeaders({ host: cfg.host, path, query, region: "auto", accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`sample list answered ${res.status}`); // status only: the body names the bucket
    for (const [, item] of body.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const raw = item.match(/<Key>([^<]*)<\/Key>/)?.[1];
      if (raw === undefined) continue;
      const key = xmlText(raw);
      if (!key || key.endsWith("/")) continue; // "folder" placeholders
      const name = key.slice(key.lastIndexOf("/") + 1);
      if (name.startsWith(".")) continue;
      const section = sectionOf(key);
      const rel = key.slice(section.prefix.length).split("/");
      const episode = rel.length > 1 ? rel[0] : "";
      files.push({
        key,
        section: section.prefix,
        episode,
        path: (episode ? rel.slice(1) : rel).join("/"),
        name,
        size: Number(item.match(/<Size>(\d+)<\/Size>/)?.[1] ?? 0),
        video: /\.(mp4|mov|webm)$/i.test(name),
      });
    }
    token = /<IsTruncated>true<\/IsTruncated>/.test(body) ? body.match(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/)?.[1] : undefined;
    if (!token) break;
    token = xmlText(token);
  }
  const by = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  const order = (p: string) => (SECTIONS.findIndex((s) => s.prefix === p) + 1 || 99);
  return files.sort((a, b) => order(a.section) - order(b.section) || by.compare(a.section, b.section) || by.compare(a.episode, b.episode) || by.compare(a.path, b.path));
}

/**
 * Every file in the sample bucket: the whole 50-hour sample goes to everyone who requests a sample,
 * whatever setup they picked. Listed at most every 5 minutes. Throws if the bucket can't be read.
 */
export async function sampleFiles(): Promise<SampleFile[]> {
  const { cfg, error } = sampleConfig();
  if (!cfg) throw new Error(error);
  if (listed && Date.now() - listed.at < LIST_TTL_MS) return listed.files;
  const files = await listBucket(cfg);
  listed = { at: Date.now(), files };
  return files;
}

/** A presigned URL for one listed file: `view` plays in the page, `download` saves it under its own name. */
export function presignFile(key: string, mode: "view" | "download"): string {
  const { cfg, error } = sampleConfig();
  if (!cfg) throw new Error(error);
  const name = key.split("/").pop()!.replace(/["\\\r\n]/g, "_");
  const path = `/${encodeKeyPath(cfg.bucket)}/${encodeKeyPath(key)}`;
  const q = presignedGetQuery({
    host: cfg.host,
    path,
    region: "auto",
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    // A download only has to start in time; a preview keeps fetching ranges while it plays.
    expiresSeconds: mode === "download" ? 5 * 60 : 30 * 60,
    params: { "response-content-disposition": `${mode === "download" ? "attachment" : "inline"}; filename="${name}"` },
  });
  return `${cfg.origin}${path}?${q}`;
}

// ---------------------------------------------------------------- this browser

/**
 * The secret that identifies this browser to its sample access (only its SHA-256 is stored).
 * httpOnly: page scripts can't read it. Kept 8 days, a little longer than an access lasts.
 */
export const DEVICE_COOKIE = "ots_sample_device";

export async function deviceSecret(create: boolean): Promise<string | null> {
  const jar = await cookies();
  const have = jar.get(DEVICE_COOKIE)?.value;
  if (have && /^[0-9a-f]{64}$/.test(have)) return have;
  if (!create) return null;
  const made = randomBytes(32).toString("hex");
  jar.set(DEVICE_COOKIE, made, { path: "/", httpOnly: true, secure: settings.cookieSecure, sameSite: "lax", maxAge: 8 * 24 * 3600 });
  return made;
}

/** A random access id: 32 hex characters (ots_sample_issue makes them). */
export const isAccessId = (s: string) => /^[0-9a-f]{32}$/.test(s);

/**
 * "Signed in on this browser" for the file links, separate from the browser's identity above. The page
 * itself never uses it: it asks for the password every time it opens. Set at each sign-in for a few
 * hours, so preview / download links work in this browser after signing in, and cleared on sign-out.
 * The access stays bound to the browser either way, so the same browser signs back in with the
 * password while every other browser is still refused. (Clearing the identity would lock the customer
 * out of their own sample; freeing the access would let anyone sign out and hand the password on.)
 */
export const SIGNED_IN_COOKIE = "ots_sample_in";
const SIGNED_IN_SECONDS = 8 * 3600;

export async function signedIn(access: string): Promise<boolean> {
  return (await cookies()).get(SIGNED_IN_COOKIE)?.value === access;
}

export async function setSignedIn(access: string | null): Promise<void> {
  const jar = await cookies();
  if (access) jar.set(SIGNED_IN_COOKIE, access, { path: "/", httpOnly: true, secure: settings.cookieSecure, sameSite: "lax", maxAge: SIGNED_IN_SECONDS });
  else jar.set(SIGNED_IN_COOKIE, "", { path: "/", httpOnly: true, secure: settings.cookieSecure, sameSite: "lax", maxAge: 0 });
}
