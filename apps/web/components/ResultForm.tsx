"use client";

import { useActionState } from "react";
import type { ActionResult } from "@/app/actions";

/** A <form> bound to a server action that returns {ok, message}, with a status line. */
export function ResultForm({
  action,
  children,
  submitLabel,
  className,
}: {
  action: (fd: FormData) => Promise<ActionResult>;
  children: React.ReactNode;
  submitLabel: string;
  className?: string;
}) {
  const [state, formAction, pending] = useActionState(async (_: ActionResult | null, fd: FormData) => action(fd), null);
  return (
    <form action={formAction} className={className}>
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn btn-primary btn-sm" disabled={pending}>
          {pending ? "Working…" : submitLabel}
        </button>
        {state && (
          <span role="status" className={`font-mono text-xs ${state.ok ? "" : "text-red"}`}>
            {state.message}
          </span>
        )}
      </div>
    </form>
  );
}
