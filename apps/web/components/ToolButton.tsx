"use client";

import { useState, useTransition } from "react";
import { runToolAction } from "@/app/actions";
import type { ToolKey } from "@offerward/core/tools";

export function ToolButton({ appId, tool, label, disabled }: { appId: number; tool: ToolKey; label: string; disabled?: boolean }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState("");
  return (
    <span className="inline-flex flex-col gap-1">
      <button
        className="btn btn-sm"
        disabled={disabled || pending}
        onClick={() =>
          start(async () => {
            setErr("");
            const r = await runToolAction(appId, tool);
            if (!r.ok) setErr(r.message);
          })
        }
      >
        {pending ? "Working…" : label}
      </button>
      {err && <span className="max-w-xs text-xs text-red">{err}</span>}
    </span>
  );
}
