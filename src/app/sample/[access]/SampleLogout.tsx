"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { sampleLogout, type SampleLoginState } from "../actions";

/** Signs this browser out; the page then shows the sign-in form (the same password works here again). */
export function SampleLogout() {
  const [state, action, pending] = useActionState<SampleLoginState, FormData>(sampleLogout, { ok: false, error: null });
  const router = useRouter();
  useEffect(() => {
    if (state.ok) router.refresh();
  }, [state.ok, router]);
  return (
    <form action={action}>
      <button
        type="submit"
        disabled={pending || state.ok}
        className="h-9 rounded-full border border-line bg-white px-4 text-sm font-medium hover:bg-surface disabled:opacity-60"
      >
        {pending || state.ok ? "Signing out…" : "Sign out"}
      </button>
    </form>
  );
}
