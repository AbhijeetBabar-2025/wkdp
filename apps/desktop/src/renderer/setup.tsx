import { useState } from "react";
import { call, useAction, useRead } from "./bridge";

const REPO = "https://github.com/AbhijeetBabar-2025/wkdp";
import type { Gmail as GmailT, Setup as SetupT, Status as StatusT } from "./types";
import { Loading, PageHead, Status } from "./ui";

function Step({ n, title, done, optional, children }: { n: number; title: string; done: boolean; optional?: boolean; children: React.ReactNode }) {
  return (
    <section className="card stack" aria-label={title}>
      <div className="step-title"><span className="tag">{n}</span><h2>{title}</h2><span className={done ? "done" : optional ? "muted" : "todo"}>{done ? "Done" : optional ? "Optional" : "To do"}</span></div>
      {children}
    </section>
  );
}

/** Optional: Gmail, through the person's own Google "Desktop app" OAuth client. */
function GmailStep() {
  const { data, error } = useRead<GmailT>("gmail");
  const client = useAction();
  const connect = useAction();
  const act = useAction();
  if (!data) return <Step n={4} title="Connect Gmail (optional)" done={false} optional><Loading error={error} /></Step>;
  const waiting = connect.busy || data.connecting;
  return (
    <Step n={4} title="Connect Gmail (optional)" done={!!data.account} optional>
      <p className="small" style={{ margin: 0, maxWidth: 680 }}>Reads job emails and LinkedIn job alerts, keeps applications up to date and drafts replies. Replies are sent only when you click Send. Offerward asks Google to read your mail and to create drafts.</p>
      {data.account ? (
        <div className="row">
          <span className="tag green">Connected</span><span className="mono">{data.account}</span>
          <span className="small muted">{data.lastSync ? `Last synced ${new Date(data.lastSync).toLocaleString()}` : "Not synced yet"}</span>
          <button className="btn btn-sm btn-primary" disabled={act.busy} onClick={() => act.run("syncInbox")}>{act.busy ? "Syncing…" : "Sync inbox now"}</button>
          <button className="btn btn-sm" disabled={act.busy} onClick={() => act.run("disconnectGmail")}>Disconnect Gmail</button>
          <Status result={act.result} />
        </div>
      ) : (
        <>
          <details className="small" open={!data.configured}>
            <summary>Create your Google client (once, about 5 minutes)</summary>
            <ol style={{ margin: "8px 0 0", paddingLeft: 20, display: "grid", gap: 4 }}>
              <li>In Google Cloud Console, open or create a project and enable the <b>Gmail API</b>.</li>
              <li>Set up the <b>OAuth consent screen</b> (External, Testing) and add your Gmail address as a test user.</li>
              <li>Under <b>Credentials</b>, create an <b>OAuth client ID</b> of type <b>Desktop app</b>. No redirect address is needed.</li>
              <li>Paste its client ID and secret below.</li>
            </ol>
            <div className="row" style={{ marginTop: 8 }}><button type="button" className="btn btn-sm" onClick={() => act.run("openLink", { url: "https://console.cloud.google.com/apis/credentials" })}>Open Google Cloud credentials</button></div>
          </details>
          <form className="grid2" onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const fd = new FormData(form);
            const r = await client.run("saveGoogleClient", { clientId: String(fd.get("clientId") ?? ""), clientSecret: String(fd.get("clientSecret") ?? "") });
            if (r.ok) form.reset();
          }}>
            <label className="field"><span className="label">Client ID {data.configured ? "(saved; enter both to replace)" : ""}</span><input className="input" name="clientId" autoComplete="off" placeholder="1234-abc.apps.googleusercontent.com" /></label>
            <label className="field"><span className="label">Client secret</span><input className="input" name="clientSecret" type="password" autoComplete="off" placeholder={data.configured ? "••••••••••••" : "GOCSPX-…"} /></label>
            <div className="row"><button className="btn" disabled={client.busy}>Save Google client</button><Status result={client.result} /></div>
          </form>
          <div className="row">
            <button className="btn btn-primary" disabled={!data.configured || waiting} onClick={() => connect.run("connectGmail")}>{waiting ? "Waiting for Google in your browser…" : "Connect Gmail"}</button>
            {!data.configured && <span className="small muted">Save the Google client first.</span>}
            <Status result={connect.result} />
          </div>
        </>
      )}
    </Step>
  );
}

/** First run: AI, a resume, the essential answers. Shown until all three are in place, and reachable any time after. */
export function Setup({ status, go }: { status: StatusT | null; go: (screen: "answers") => void }) {
  const { data, error } = useRead<SetupT>("setup");
  const ai = useAction();
  const resume = useAction();
  const [choice, setChoice] = useState<"claude" | "lmstudio" | null>(null);
  if (!data) return <><PageHead kicker="First run" title="Set up Offerward" /><Loading error={error} /></>;
  const provider = choice ?? data.provider;
  const keySet = data.secrets.ANTHROPIC_API_KEY || data.secrets.ANTHROPIC_AUTH_TOKEN;
  const local = data.found.local;
  const found = [local && `${local.kind === "ollama" ? "Ollama" : "LM Studio"} · ${local.model}`, data.found.claudeSignIn && "Claude sign-in"].filter(Boolean);
  return (
    <>
      <PageHead kicker="First run" title="Set up Offerward" />
      <p className="muted" style={{ marginBottom: 16, maxWidth: 680 }}>Everything stays on this Mac. Your AI key goes in the macOS Keychain; nothing is sent anywhere except to the AI you choose and the job sites it applies to.</p>
      {data.problem && <div className="card soft-red" role="alert" style={{ marginBottom: 14 }}>{data.problem}</div>}
      <div className="steps">
        <Step n={1} title="Choose your AI" done={data.aiReady}>
          <div className="row" style={{ gap: 18 }} role="radiogroup" aria-label="AI provider">
            <label className="check"><input type="radio" name="provider" checked={provider === "claude"} onChange={() => setChoice("claude")} /> Claude (API key or Claude sign-in)</label>
            <label className="check"><input type="radio" name="provider" checked={provider === "lmstudio"} onChange={() => setChoice("lmstudio")} /> A local model: LM Studio or Ollama (free, slower)</label>
          </div>
          <div className="row">
            <span className="small">{found.length ? `Found on this Mac: ${found.join(" · ")}` : "Nothing found on this Mac yet."}</span>
            <button type="button" className="btn" disabled={ai.busy} onClick={() => ai.run("recheckAi")}>Check this Mac again</button>
          </div>
          {provider === "claude" ? (
            <form className="row" style={{ alignItems: "flex-end" }} onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const key = String(new FormData(form).get("key") ?? "");
              const r = await ai.run("saveSettings", { AI_PROVIDER: "claude" });
              if (r.ok && key.trim()) {
                const s = await ai.run("saveSecret", { name: "ANTHROPIC_API_KEY", value: key });
                if (s.ok) form.reset();
              }
            }}>
              <label className="field" style={{ flex: 1, minWidth: 280 }}>
                <span className="label">Anthropic API key {keySet ? "(saved; enter a new one to replace it)" : ""}</span>
                <input className="input" name="key" type="password" autoComplete="off" placeholder={keySet ? "••••••••••••" : "sk-ant-…"} />
              </label>
              <button className="btn btn-primary" disabled={ai.busy}>Save</button>
              {data.secrets.ANTHROPIC_API_KEY && <button type="button" className="btn" disabled={ai.busy} onClick={() => ai.run("saveSecret", { name: "ANTHROPIC_API_KEY", value: "" })}>Remove key</button>}
              <p className="small muted" style={{ margin: 0, flexBasis: "100%", maxWidth: 680 }}>
                No key? Run <span className="mono">ant auth login</span> once in Terminal to sign in to your Claude Console account, and Offerward finds it by itself.
                Max, Ultra and Team plans include monthly API credits: claim them in claude.ai under Settings, Billing.
              </p>
            </form>
          ) : (
            <form className="grid2" onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              ai.run("saveSettings", { AI_PROVIDER: "lmstudio", LMSTUDIO_URL: String(fd.get("url") ?? ""), LMSTUDIO_MODEL: String(fd.get("model") ?? "") });
            }}>
              <label className="field"><span className="label">Server address</span><input className="input" name="url" defaultValue={data.settings.LMSTUDIO_URL ?? local?.url ?? "http://localhost:1234/v1"} /></label>
              <label className="field"><span className="label">Model</span><input className="input" name="model" defaultValue={data.settings.LMSTUDIO_MODEL ?? local?.model ?? ""} placeholder="qwen2.5-14b-instruct" /></label>
              <div className="row"><button className="btn btn-primary" disabled={ai.busy}>Use this local model</button></div>
            </form>
          )}
          <div className="row"><Status result={ai.result} />{data.aiReady && <span className="mono muted">Using {data.aiLabel}</span>}</div>
        </Step>

        <Step n={2} title="Add your resume" done={data.resumes.length > 0}>
          {data.resumes.length > 0 && (
            <ul className="stack" style={{ listStyle: "none", padding: 0, margin: 0, gap: 6 }}>
              {data.resumes.map((r) => (
                <li key={r.id} className="row">
                  <span className="mono" style={{ wordBreak: "break-all" }}>{r.filename}</span>
                  {r.isDefault ? <span className="tag green">Default</span> : <button className="btn btn-sm" onClick={() => resume.run("setDefaultResume", { id: r.id })}>Make default</button>}
                </li>
              ))}
            </ul>
          )}
          <div className="row"><button className="btn btn-primary" disabled={resume.busy} onClick={() => resume.run("pickResume")}>{resume.busy ? "Reading…" : "Choose a resume file"}</button><span className="small muted">PDF, Word (.docx) or text</span><Status result={resume.result} /></div>
        </Step>

        <Step n={3} title="Fill your answers bank" done={!!status && status.missing.length === 0}>
          {status && status.missing.length > 0 ? <p className="small">Still needed: {status.missing.join(" · ")}</p> : <p className="small">Name, email, phone and the other essentials are filled.</p>}
          <div className="row"><button className="btn" onClick={() => go("answers")}>Open answers bank</button></div>
        </Step>

        <GmailStep />

        <section className="card small row" aria-label="Legal">
          <span className="muted">Offerward is open source (Apache License 2.0).</span>
          <button type="button" className="btn btn-sm" onClick={() => call("openLicenses")}>Open-source licenses</button>
          <button type="button" className="btn btn-sm" onClick={() => call("openLink", { url: `${REPO}/blob/main/PRIVACY.md` })}>Privacy</button>
          <button type="button" className="btn btn-sm" onClick={() => call("openLink", { url: `${REPO}/blob/main/docs/RESPONSIBLE_USE.md` })}>Responsible use</button>
        </section>

        <section className="card soft-gold small">
          The engine fills forms in its own Chromium. If it has never run on this Mac, install that browser once in Terminal with <code className="mono">npx playwright install chromium</code>; until then, runs end in Needs you saying the browser is missing.
        </section>
      </div>
    </>
  );
}
