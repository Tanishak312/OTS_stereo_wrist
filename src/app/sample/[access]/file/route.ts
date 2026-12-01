import { NextResponse } from "next/server";
import { deviceSecret, isAccessId, presignFile, sampleFiles, signedIn } from "@/lib/sample-portal";
import { kioskClient } from "@/lib/supabase";

// One sample file: /sample/<access>/file?k=<key>&as=view|download. Only for the browser that signed
// in to this access, and only for a file listed in the sample bucket; then a redirect to a short-lived
// presigned R2 URL for that file alone. Nothing a visitor sends is ever signed as a path of its own.

export const dynamic = "force-dynamic";

const plain = (status: number, text: string) =>
  new NextResponse(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

export async function GET(request: Request, { params }: { params: Promise<{ access: string }> }) {
  const { access } = await params;
  const url = new URL(request.url);
  const key = url.searchParams.get("k") ?? "";
  const mode = url.searchParams.get("as") === "view" ? "view" : "download";
  if (!isAccessId(access) || !key) return plain(404, "Not found");

  const device = await deviceSecret(false);
  if (!device || !(await signedIn(access))) return plain(401, "Sign in on the sample page first.");
  const { data, error } = await kioskClient().rpc("ots_sample_session", { p_access: access, p_device: device });
  if (error) {
    console.error("[sample file] session", error.code, error.message);
    return plain(503, "Not available right now. Try again in a moment.");
  }
  const session = (Array.isArray(data) ? data[0] : data) as { email: string } | undefined;
  if (!session) return plain(401, "Sign in on the sample page first.");

  try {
    const files = await sampleFiles();
    if (!files.some((f) => f.key === key)) return plain(404, "Not found");
    return new NextResponse(null, {
      status: 302,
      headers: { location: presignFile(key, mode), "cache-control": "no-store", "referrer-policy": "no-referrer" },
    });
  } catch (e) {
    console.error("[sample file]", e instanceof Error ? e.message : "error");
    return plain(503, "Not available right now. Try again in a moment.");
  }
}
