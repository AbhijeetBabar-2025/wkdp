"use client";

import { useState, useTransition } from "react";
import { discardDraftAction, saveDraftAction, sendDraftAction } from "@/app/actions";

export type DraftView = { id: number; to_addr: string; subject: string; body: string; status: string; sent_at: string | null };

export function DraftEditor({ draft }: { draft: DraftView }) {
  const [body, setBody] = useState(draft.body);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const locked = draft.status !== "pending";

  const act = (fn: () => Promise<{ ok: boolean; message: string } | void>) =>
    start(async () => {
      const r = await fn();
      if (r) setMsg({ ok: r.ok, text: r.message });
      setConfirming(false);
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="font-mono text-xs">
        <div><span className="text-muted">TO</span> {draft.to_addr}</div>
        <div><span className="text-muted">RE</span> {draft.subject}</div>
      </div>
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        readOnly={locked}
        rows={10}
        className="input font-sans text-sm leading-relaxed"
        aria-label="Reply body"
      />
      {locked ? (
        <p className="tag w-fit bg-white">{draft.status === "sent" ? `Sent ${draft.sent_at ? new Date(draft.sent_at).toLocaleString() : ""}` : "Discarded"}</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {confirming ? (
            <>
              <span className="font-mono text-xs font-bold">Send this email now?</span>
              <button className="btn btn-sm btn-ink" disabled={pending} onClick={() => act(() => sendDraftAction(draft.id, body))}>
                {pending ? "Sending…" : "Yes, send ✉️"}
              </button>
              <button className="btn btn-sm" disabled={pending} onClick={() => setConfirming(false)}>Cancel</button>
            </>
          ) : (
            <>
              <button className="btn btn-sm btn-primary" disabled={pending || !body.trim()} onClick={() => setConfirming(true)}>Send…</button>
              <button className="btn btn-sm" disabled={pending} onClick={() => act(() => saveDraftAction(draft.id, body))}>Save to Gmail drafts</button>
              <button className="btn btn-sm btn-danger" disabled={pending} onClick={() => act(() => discardDraftAction(draft.id))}>Discard</button>
            </>
          )}
          {msg && <span role="status" className={`font-mono text-xs ${msg.ok ? "" : "text-red"}`}>{msg.text}</span>}
        </div>
      )}
      {!locked && <p className="text-xs text-muted">Not sending? It stays in your Gmail Drafts, in the same thread.</p>}
    </div>
  );
}
