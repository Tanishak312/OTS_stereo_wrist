"use server";

import { allow, visitorIp } from "@/lib/rate-limit";
import { SECTIONS, deviceSecret, isAccessId, sampleFiles, sectionOf, setSignedIn, type SampleFile, type SampleSection } from "@/lib/sample-portal";
import { kioskClient } from "@/lib/supabase";

/** What the page shows after a sign-in: the files come back with it, so a reload asks for the password again. */
export type SampleView = { email: string; expiresAt: string; files: SampleFile[]; sections: SampleSection[] };
export type SampleLoginState = { ok: boolean; error: string | null; view?: SampleView };

const UNAVAILABLE = "Sign-in isn't available right now. Please try again later.";

/**
 * Signs this browser in to a sample page and returns the sample's files. The first browser to sign in
 * with the right email and password keeps the page for its 7 days; any other browser is refused
 * (supabase/018). The page asks for the password every time it is opened (it never shows files on its
 * own). Failed tries never lock anyone out; a fast run of tries from one address is only slowed down.
 */
export async function sampleLogin(_prev: SampleLoginState, form: FormData): Promise<SampleLoginState> {
  const access = String(form.get("access") ?? "");
  const email = String(form.get("email") ?? "").trim();
  const password = String(form.get("password") ?? "").trim();
  if (!isAccessId(access)) return { ok: false, error: "This link isn't complete. Open it from your email again." };
  if (!email || !password) return { ok: false, error: "Enter the email and password from your email." };
  if (!allow("sample-login", await visitorIp(), 20, 10 * 60_000)) {
    return { ok: false, error: "Too many tries from here. Wait a few minutes, then try again." };
  }

  const device = (await deviceSecret(true))!;
  let client;
  try {
    client = kioskClient();
  } catch (e) {
    console.error("[sampleLogin] config", e instanceof Error ? e.message : e);
    return { ok: false, error: UNAVAILABLE };
  }
  const { data, error } = await client.rpc("ots_sample_login", { p_access: access, p_email: email, p_password: password, p_device: device });
  if (error) {
    console.error("[sampleLogin] rpc", error.code, error.message);
    return { ok: false, error: UNAVAILABLE };
  }
  switch (data) {
    case "ok":
      break;
    case "expired":
      return { ok: false, error: "This sample's 7 days are over. Reply to the email if you'd like it again." };
    case "other_device":
      return { ok: false, error: "This sample is already open on another browser or device. It can only be used on the one it was first opened on." };
    default:
      return { ok: false, error: "That email and password don't match this link. Copy them from your email." };
  }

  try {
    const s = await client.rpc("ots_sample_session", { p_access: access, p_device: device });
    const session = (Array.isArray(s.data) ? s.data[0] : s.data) as { email: string; expires_at: string } | undefined;
    if (s.error || !session) throw new Error(s.error?.message ?? "no session after sign-in");
    const files = await sampleFiles();
    // Known datasets in SECTIONS order, then any folder added since.
    const present = new Map(files.map((f) => [f.section, sectionOf(f.key)]));
    const sections = [...SECTIONS.filter((x) => present.has(x.prefix)), ...[...present.values()].filter((x) => !SECTIONS.some((k) => k.prefix === x.prefix))];
    // Lets this browser's preview / download links through (src/app/sample/[access]/file) for a while.
    await setSignedIn(access);
    return { ok: true, error: null, view: { email: session.email, expiresAt: session.expires_at, files, sections } };
  } catch (e) {
    console.error("[sampleLogin] files", e instanceof Error ? e.message : e);
    return { ok: false, error: "Your sample can't be shown right now. Please try again in a few minutes." };
  }
}

/**
 * Signs this browser out. The access stays bound to this browser (see SIGNED_IN_COOKIE), so signing
 * back in here works with the same password and other browsers stay out.
 */
export async function sampleLogout(): Promise<void> {
  await setSignedIn(null);
}
