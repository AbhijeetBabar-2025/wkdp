"use client";

import { useState, useTransition } from "react";
import { checkNowAction } from "@/app/engine-actions";

export function CheckNowButton() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <button className="btn btn-sm" disabled={pending} onClick={() => start(async () => { const r = await checkNowAction(); setMsg({ ok: r.ok, text: r.message }); })}>
        {pending ? "Checking…" : "Check jobs now"}
      </button>
      {msg && <span role="status" className={`max-w-xs font-mono text-[11px] ${msg.ok ? "" : "text-red"}`}>{msg.text}</span>}
    </span>
  );
}
