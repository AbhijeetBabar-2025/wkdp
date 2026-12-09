import type { ReactNode } from "react";
import { call } from "./bridge";

export const STATE_LABEL: Record<string, [string, string]> = {
  new: ["New", "ghost"], filtered: ["Filtered", "ghost"], matched: ["Matched", "blue"], queued: ["Queued", "gold"],
  dry_run: ["Dry run done", "gold"], applied: ["Applied", "green"], needs_you: ["Needs you", "red"],
  skipped: ["Skipped", "ghost"], check_manually: ["Check manually", "orange"],
};

export function StateTag({ state }: { state: string }) {
  const [label, tone] = STATE_LABEL[state] ?? [state, "ghost"];
  return <span className={`tag ${tone}`}>{label}</span>;
}

export function Status({ result }: { result: { ok: boolean; message: string } | null }) {
  if (!result) return null;
  return <span role="status" className={`status-line ${result.ok ? "" : "error"}`}>{result.message}</span>;
}

export function PageHead({ kicker, title, children }: { kicker: string; title: string; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <div className="kicker">{kicker}</div>
        <h1>{title}</h1>
      </div>
      {children && <div className="row">{children}</div>}
    </div>
  );
}

/** A job link opens in the system browser (https only, checked again in the main process). */
export function JobLink({ url, children }: { url: string | null; children: ReactNode }) {
  if (!url) return <>{children}</>;
  return <button type="button" className="link" onClick={() => call("openLink", { url })}>{children}</button>;
}

export function Loading({ error }: { error: string | null }) {
  return <div className={error ? "card soft-red" : "empty"}>{error ?? "Loading…"}</div>;
}

export const usd = (n: number) => `$${n.toFixed(2)}`;
export const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "never");
