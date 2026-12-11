import { scoped } from "@/lib/session";
import fs from "node:fs";
import path from "node:path";
import Link from "next/link";
import { dryRunDaysLeft, isDryRun, isPaused } from "@offerward/core/engine/prefs";
import { aiLimitHolds, todayDigest } from "@offerward/core/engine/pipeline";
import { listPostings } from "@offerward/core/discovery/postings";
import { listFavorites } from "@offerward/core/discovery/favorites";
import { missingEssentials } from "@offerward/core/apply/answers";
import { get } from "@offerward/core/db";
import { safeUrl } from "@offerward/core/safe";
import { dismissCheckManuallyAction, endDryRunAction, markAppliedManuallyAction, setPausedAction, skipPostingAction } from "@/app/engine-actions";
import { CheckNowButton } from "./CheckNowButton";
import { TERMS, TERMS_VERSION, termsAccepted } from "@offerward/core/terms";
import { acceptTermsAction } from "@/app/engine-actions";

export async function EnginePanel() {
  return scoped(() => {
    const paused = isPaused();
    const dry = isDryRun();
    const digest = todayDigest();
    const needsYou = [...listPostings("needs_you", 20), ...listPostings("check_manually", 20)];
    const missing = missingEssentials();
    const followed = listFavorites().length;
    if (!termsAccepted()) {
      return (
        <section className="card mb-8 max-w-3xl p-6" aria-label={TERMS.title}>
          <p className="kicker">Read this once</p>
          <h2 className="mb-3 text-2xl font-bold">{TERMS.title}</h2>
          <ol className="mb-3 flex list-decimal flex-col gap-2 pl-5">{TERMS.points.map((p) => <li key={p}>{p}</li>)}</ol>
          <p className="mb-4 text-sm text-muted">Until you accept, Offerward still finds and scores jobs, but fills and sends nothing.</p>
          <form action={acceptTermsAction.bind(null, TERMS_VERSION)}><button className="btn btn-primary">I understand and accept</button></form>
        </section>
      );
    }
    return (
      <section className="card mb-8 p-5" aria-label="Auto-apply">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h2 className="text-xl font-bold">🤖 Auto-apply</h2>
          <span className={`tag ${paused ? "bg-red-soft" : "bg-green-soft"}`}>{paused ? "Paused" : "Running"}</span>
          {dry && <span className="tag bg-gold-soft">Dry run · {dryRunDaysLeft()}d left</span>}
          {aiLimitHolds() && <Link href="/settings" className="tag bg-red-soft">Monthly AI limit reached: queue waiting</Link>}
          <span className="font-mono text-xs">Today: {digest.submitted ?? 0} applied · {digest.dry_run_ok ?? 0} dry-run · {digest.needs_you ?? 0} need you · {digest.skipped ?? 0} skipped</span>
          <span className="ml-auto flex gap-2">
            <CheckNowButton />
            <form action={setPausedAction.bind(null, !paused)}><button className={`btn btn-sm ${paused ? "btn-primary" : ""}`}>{paused ? "Resume" : "Pause"}</button></form>
            {dry && <form action={endDryRunAction}><button className="btn btn-sm btn-danger">End dry run</button></form>}
          </span>
        </div>
        {followed === 0 && <p className="mb-2 text-sm">Follow up to 10 companies on <Link href="/favorites" className="underline">Favorites</Link> to start. LinkedIn job-alert emails are picked up automatically.</p>}
        {missing.length > 0 && <p className="mb-2 text-sm text-red">Fill your <Link href="/profile#answers" className="underline">answers bank</Link> first: {missing.join(", ")}.</p>}
        {needsYou.length > 0 && (
          <>
            <h3 className="mt-4 mb-2 font-bold">🙋 Needs you ({needsYou.length})</h3>
            <ul className="flex flex-col gap-2">
              {needsYou.map((p) => {
                const shot = get<{ screenshot_path: string | null }>("SELECT screenshot_path FROM apply_runs WHERE posting_id = ? AND screenshot_path IS NOT NULL ORDER BY id DESC LIMIT 1", p.id)?.screenshot_path;
                const link = safeUrl(p.apply_url);
                return (
                  <li key={p.id} className="border-[3px] border-ink bg-orange-soft p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold">{p.company}</span><span>— {p.title}</span>
                      <span className="ml-auto flex gap-2">
                        {link && <a href={link} target="_blank" rel="noreferrer" className="btn btn-sm btn-primary">Open form</a>}
                        {shot && fs.existsSync(shot) && <a href={`/api/screenshots/${path.basename(shot)}`} target="_blank" className="btn btn-sm">Screenshot</a>}
                        <form action={markAppliedManuallyAction.bind(null, p.id)}><button className="btn btn-sm">I applied</button></form>
                        {p.state === "check_manually" ? (
                          <form action={dismissCheckManuallyAction.bind(null, p.id)}><button className="btn btn-sm">Not submitted — dismiss</button></form>
                        ) : (
                          <form action={skipPostingAction.bind(null, p.id)}><button className="btn btn-sm">Skip</button></form>
                        )}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-xs">{p.state_reason}</p>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>
    );
  });
}
