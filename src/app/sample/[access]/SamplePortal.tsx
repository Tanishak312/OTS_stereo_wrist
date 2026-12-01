"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { sampleLogin, sampleLogout, type SampleLoginState, type SampleView } from "../actions";
import { SampleFiles } from "./SampleFiles";

const FIELD = "mt-1.5 h-12 w-full rounded-xl border border-line bg-white px-4 text-[16px] outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

const until = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) + " IST";

/**
 * The sample page: always the sign-in form first, every time the page is opened (a reload or the link
 * again asks once more). A correct sign-in returns the files with it; they live only in this page.
 */
export function SamplePortal({ access }: { access: string }) {
  const [state, action, pending] = useActionState<SampleLoginState, FormData>(sampleLogin, { ok: false, error: null });
  const [view, setView] = useState<SampleView | null>(null);
  const [leaving, startLeaving] = useTransition();
  useEffect(() => {
    if (state.ok && state.view) setView(state.view);
  }, [state]);

  if (view) {
    const signOut = () =>
      startLeaving(async () => {
        await sampleLogout();
        setView(null);
      });
    return (
      <>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="eyebrow text-[13px] tracking-[0.2em] text-brand">Free sample</p>
            <h1 className="mt-2 text-[26px] leading-tight font-medium lg:text-[34px]">Your 50-hour sample</h1>
          </div>
          <button
            type="button"
            onClick={signOut}
            disabled={leaving}
            className="h-9 shrink-0 rounded-full border border-line bg-white px-4 text-sm font-medium hover:bg-surface disabled:opacity-60"
          >
            {leaving ? "Signing out…" : "Sign out"}
          </button>
        </div>
        <p className="mt-2 text-muted">
          Signed in as {view.email} · open on this browser until {until(view.expiresAt)}
        </p>
        <SampleFiles access={access} files={view.files} sections={view.sections} />
      </>
    );
  }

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
          disabled={pending}
          className="h-12 w-full rounded-full bg-brand text-[16px] font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
        >
          {pending ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}
