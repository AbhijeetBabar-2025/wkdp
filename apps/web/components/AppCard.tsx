import Link from "next/link";
import type { Application } from "@offerward/core/applications";
import { displayStatus, STATUS_LABEL } from "@offerward/core/status";

function ago(iso: string): string {
  const d = new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z");
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "1d ago";
  if (days < 30) return `${days}d ago`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function AppCard({ app }: { app: Application }) {
  const st = displayStatus(app.status, app.last_activity_at);
  return (
    <Link
      href={`/applications/${app.id}`}
      className={`card st-${st} st-card group flex flex-col gap-3 p-4 transition-[transform,box-shadow] duration-100 hover:translate-x-[2px] hover:translate-y-[2px] hover:shadow-hard-sm`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className={`tag st-tag st-${st}`}>{STATUS_LABEL[st]}</span>
        <span className="font-mono text-[11px] text-muted">{ago(app.last_activity_at)}</span>
      </div>
      <div>
        <h3 className={`text-lg leading-tight font-bold ${st === "rejected" ? "line-through decoration-2" : ""}`}>
          {app.company}
        </h3>
        <p className="text-sm text-muted">{app.role || "Role unknown"}</p>
      </div>
      <div className="mt-auto flex items-center gap-2 font-mono text-[11px] uppercase">
        {app.status_source === "manual" ? <span title="Status set by you">✋ manual</span> : <span title="Updated from email">✉️ auto</span>}
        {app.location && <span className="truncate">· {app.location}</span>}
      </div>
    </Link>
  );
}
