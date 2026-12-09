"use client";

import { useState, useTransition } from "react";
import { syncAction } from "@/app/actions";

export function SyncButton({ disabled }: { disabled?: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        className="btn btn-primary"
        disabled={disabled || pending}
        onClick={() =>
          start(async () => {
            const r = await syncAction();
            setMsg({ ok: r.ok, text: r.message });
          })
        }
      >
        <span className={pending ? "animate-spin" : ""} aria-hidden>
          ↻
        </span>
        {pending ? "Checking inbox…" : "Sync inbox"}
      </button>
      {msg && (
        <span role="status" className={`font-mono text-xs ${msg.ok ? "" : "text-red"}`}>
          {msg.text}
        </span>
      )}
    </div>
  );
}
