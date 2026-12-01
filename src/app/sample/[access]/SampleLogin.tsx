"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { sampleLogin, type SampleLoginState } from "../actions";

const FIELD = "mt-1.5 h-12 w-full rounded-xl border border-line bg-white px-4 text-[16px] outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

export function SampleLogin({ access }: { access: string }) {
  const [state, action, pending] = useActionState<SampleLoginState, FormData>(sampleLogin, { ok: false, error: null });
  const router = useRouter();
  // Signed in: render the page again on the server, which now finds this browser's session.
  useEffect(() => {
    if (state.ok) router.refresh();
  }, [state.ok, router]);

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-line bg-white p-6 lg:p-8">
      <p className="eyebrow text-[13px] tracking-[0.2em] text-brand">Free sample</p>
      <h1 className="mt-2 text-[24px] leading-tight font-medium">Sign in to your sample</h1>
      <p className="mt-2 text-[15px] text-muted">
        Use the email and password from the email we sent you. The sample opens on the first browser you sign in with, and only on that one.
      </p>
      <form action={action} className="mt-6 space-y-4">
        <input type="hidden" name="access" value={access} />
        <label className="block text-sm font-medium">
          Email
          <input name="email" type="email" autoComplete="email" required className={FIELD} />
        </label>
        <label className="block text-sm font-medium">
          Password
          <input name="password" type="password" autoComplete="current-password" required className={FIELD} />
        </label>
        {state.error && (
          <p role="alert" className="rounded-xl bg-danger-50 px-4 py-3 text-sm text-danger">
            {state.error}
          </p>
        )}
        <button
          type="submit"
          disabled={pending || state.ok}
          className="h-12 w-full rounded-full bg-brand text-[16px] font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
        >
          {pending || state.ok ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}
