import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { useAction, useRead } from "./bridge";
import { Answers, Favorites, Preferences } from "./forms";
import { Agreement, History } from "./history";
import { NeedsYou, Postings } from "./jobs";
import { Setup } from "./setup";
import type { Status as StatusT } from "./types";
import { Status } from "./ui";

type Screen = "needs" | "postings" | "history" | "favorites" | "answers" | "prefs" | "setup";
const NAV: [Screen, string][] = [["needs", "Needs you"], ["postings", "Postings"], ["history", "History"], ["favorites", "Favorites"], ["answers", "Answers"], ["prefs", "Preferences"], ["setup", "Setup"]];

function TopBar({ s }: { s: StatusT }) {
  const act = useAction();
  const d = s.digest;
  return (
    <div className="bar" aria-label="Auto-apply">
      <div className="bar-info">
        <span className={`tag ${s.paused ? "red" : "green"}`}>{s.paused ? "Paused" : "Running"}</span>
        {s.dryRun && <span className="tag gold">Dry run · {s.dryRunDaysLeft}d left</span>}
        {s.aiLimit && <span className="tag red">Monthly AI limit reached: queue waiting</span>}
        <span className="digest">Today: {d.submitted ?? 0} applied · {d.dry_run_ok ?? 0} dry-run · {d.needs_you ?? 0} need you · {d.skipped ?? 0} skipped</span>
        <Status result={act.result} />
      </div>
      <div className="bar-actions">
        <button className="btn btn-sm btn-primary" disabled={act.busy} onClick={() => act.run("checkNow")}>{act.busy ? "Checking…" : "Check jobs now"}</button>
        <button className="btn btn-sm" onClick={() => act.run("setPaused", { paused: !s.paused })}>{s.paused ? "Resume" : "Pause"}</button>
        {s.dryRun && <button className="btn btn-sm btn-danger" onClick={() => act.run("endDryRun")}>End dry run</button>}
      </div>
    </div>
  );
}

function App() {
  const { data: status } = useRead<StatusT>("status");
  const [screen, setScreen] = useState<Screen | null>(null);
  // Until the person picks a screen: Setup while AI, a resume or the essential answers are missing.
  const current: Screen = screen ?? (status && !status.setupDone ? "setup" : "needs");
  return (
    <div className="shell">
      <nav className="side" aria-label="Screens">
        <div className="brand">💼 Offerward</div>
        {NAV.map(([id, label]) => (
          <button key={id} className="nav-item" aria-current={current === id ? "page" : undefined} onClick={() => setScreen(id)}>
            <span>{label}</span>
            {id === "needs" && !!status?.needsYou && <span className="count">{status.needsYou}</span>}
            {id === "setup" && status && !status.setupDone && <span className="count">!</span>}
          </button>
        ))}
        <div className="side-foot">Closing this window keeps auto-apply running in the menu bar.</div>
      </nav>
      <main className="main">
        {status && !status.termsAccepted ? <Agreement /> : <>
        {status && <TopBar s={status} />}
        {current === "needs" && <NeedsYou />}
        {current === "postings" && <Postings status={status} />}
        {current === "favorites" && <Favorites />}
        {current === "answers" && <Answers />}
        {current === "prefs" && <Preferences />}
        {current === "history" && <History />}
        {current === "setup" && <Setup status={status} go={setScreen} />}
        </>}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
