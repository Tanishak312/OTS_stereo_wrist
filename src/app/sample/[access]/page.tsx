import type { Metadata } from "next";
import { Logo } from "@/components/Logo";
import { SECTIONS, deviceSecret, isAccessId, sampleFiles, sectionOf, signedIn, type SampleFile } from "@/lib/sample-portal";
import { kioskClient } from "@/lib/supabase";
import { SampleFiles } from "./SampleFiles";
import { SampleLogin } from "./SampleLogin";
import { SampleLogout } from "./SampleLogout";

// The free 50-hour sample (the whole sample bucket, whatever setup it was requested from): sign in with
// the emailed email + password (this browser only), then preview and download the files one by one.
// See src/lib/sample-portal.ts and supabase/018.

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Your free sample · awign",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

type Session = { email: string; expires_at: string };

const until = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }) + " IST";

export default async function SamplePage({ params }: { params: Promise<{ access: string }> }) {
  const { access } = await params;
  let session: Session | null = null;
  let files: SampleFile[] | null = null;
  let problem: string | null = null;

  if (isAccessId(access)) {
    const device = await deviceSecret(false);
    // Signed out on this browser: the sign-in form, even though the access is still bound to it.
    if (device && (await signedIn(access))) {
      try {
        const { data, error } = await kioskClient().rpc("ots_sample_session", {
          p_access: access,
          p_device: device,
        });
        if (error) throw new Error(`${error.code} ${error.message}`);
        session = ((Array.isArray(data) ? data[0] : data) as Session | undefined) ?? null;
      } catch (e) {
        console.error("[sample page] session", e instanceof Error ? e.message : e);
        problem = "Your sample can't be shown right now. Please try again in a few minutes.";
      }
    }
    if (session) {
      try {
        files = await sampleFiles();
      } catch (e) {
        console.error("[sample page] files", e instanceof Error ? e.message : e);
        problem = "The files can't be listed right now. Please try again in a few minutes.";
      }
    }
  }

  // Section titles for the browser (SECTIONS plus any folder added since): plain data, no server code.
  // Known datasets in SECTIONS order, then any other folder, whatever order the files come in.
  const present = new Map((files ?? []).map((f) => [f.section, sectionOf(f.key)]));
  const sections = [...SECTIONS.filter((s) => present.has(s.prefix)), ...[...present.values()].filter((s) => !SECTIONS.some((k) => k.prefix === s.prefix))];
  return (
    <div className="min-h-dvh bg-surface">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-5">
          <Logo className="h-8" />
          {session && <SampleLogout />}
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-5 py-8 lg:py-12">
        {!isAccessId(access) ? (
          <Card>
            <h1 className="text-xl font-semibold">This link isn&rsquo;t complete</h1>
            <p className="mt-2 text-muted">Open the sample link from your email again.</p>
          </Card>
        ) : problem ? (
          <Card>
            <p role="alert">{problem}</p>
          </Card>
        ) : session && files ? (
          <>
            <p className="eyebrow text-[13px] tracking-[0.2em] text-brand">Free sample</p>
            <h1 className="mt-2 text-[26px] leading-tight font-medium lg:text-[34px]">Your 50-hour sample</h1>
            <p className="mt-2 text-muted">
              Signed in as {session.email} · open on this browser until {until(session.expires_at)}
            </p>
            <SampleFiles access={access} files={files} sections={sections} />
          </>
        ) : (
          <SampleLogin access={access} />
        )}
      </main>
    </div>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-md rounded-2xl border border-line bg-white p-6 lg:p-8">{children}</div>;
}
