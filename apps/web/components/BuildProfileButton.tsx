"use client";

import { useState, useTransition } from "react";
import { buildSearchProfileAction } from "@/app/engine-actions";

export function BuildProfileButton() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <span className="flex flex-col gap-2">
      <button type="button" className="btn btn-sm w-fit" disabled={pending} onClick={() => start(async () => { const r = await buildSearchProfileAction(); setMsg({ ok: r.ok, text: r.message }); })}>
        {pending ? "Reading your resume…" : "Build from my resume"}
      </button>
      {msg && <span role="status" className={`font-mono text-[11px] ${msg.ok ? "" : "text-red"}`}>{msg.text}</span>}
    </span>
  );
}
