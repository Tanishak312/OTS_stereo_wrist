import type { Metadata } from "next";
import { Logo } from "@/components/Logo";
import { isAccessId } from "@/lib/sample-portal";
import { SamplePortal } from "./SamplePortal";

// The free 50-hour sample (the whole sample bucket, whatever setup it was requested from). The page
// asks for the emailed email + password every time it is opened, and only on the browser that first
// signed in; the files come back with the sign-in. See src/lib/sample-portal.ts and supabase/018.

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Your free sample · awign",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function SamplePage({ params }: { params: Promise<{ access: string }> }) {
  const { access } = await params;
  return (
    <div className="min-h-dvh bg-surface">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex h-16 max-w-4xl items-center px-5">
          <Logo className="h-8" />
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-5 py-8 lg:py-12">
        {isAccessId(access) ? (
          <SamplePortal access={access} />
        ) : (
          <div className="mx-auto max-w-md rounded-2xl border border-line bg-white p-6 lg:p-8">
            <h1 className="text-xl font-semibold">This link isn&rsquo;t complete</h1>
            <p className="mt-2 text-muted">Open the sample link from your email again.</p>
          </div>
        )}
      </main>
    </div>
  );
}
