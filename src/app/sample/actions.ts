"use server";

import { allow, visitorIp } from "@/lib/rate-limit";
import { deviceSecret, isAccessId, setSignedIn } from "@/lib/sample-portal";
import { kioskClient } from "@/lib/supabase";

export type SampleLoginState = { ok: boolean; error: string | null };

/**
 * Signs this browser in to a sample page. The first browser to sign in with the right email and
 * password keeps the page for its 7 days; any other browser is refused (supabase/018). Failed tries
 * never lock anyone out; a fast run of tries from one address is only slowed down.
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
    return { ok: false, error: "Sign-in isn't available right now. Please try again later." };
  }
  const { data, error } = await client.rpc("ots_sample_login", { p_access: access, p_email: email, p_password: password, p_device: device });
  if (error) {
    console.error("[sampleLogin] rpc", error.code, error.message);
    return { ok: false, error: "Sign-in isn't available right now. Please try again later." };
  }
  switch (data) {
    case "ok":
      await setSignedIn(access);
      return { ok: true, error: null };
    case "expired":
      return { ok: false, error: "This sample's 7 days are over. Reply to the email if you'd like it again." };
    case "other_device":
      return { ok: false, error: "This sample is already open on another browser or device. It can only be used on the one it was first opened on." };
    default:
      return { ok: false, error: "That email and password don't match this link. Copy them from your email." };
  }
}

/**
 * Signs this browser out of its sample page. The access stays bound to this browser (see
 * SIGNED_IN_COOKIE), so signing back in here works with the same password and other browsers stay out.
 */
export async function sampleLogout(): Promise<SampleLoginState> {
  await setSignedIn(null);
  return { ok: true, error: null };
}
