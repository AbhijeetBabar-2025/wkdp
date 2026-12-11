import { scoped } from "@/lib/session";
import { getSetting } from "@offerward/core/db";
import { gmailAccount, googleConfigured } from "@offerward/core/gmail";
import { aiLabel, aiReady, aiSetupHint, provider } from "@offerward/core/llm";
import { legacyClaimAllowed, legacySummary } from "@offerward/core/legacy";
import { linkedinConfigured } from "@offerward/core/linkedin";
import { installedSkills } from "@offerward/core/skills";
import { PrefsForm } from "@/components/PrefsForm";
import { SourcesForm } from "@/components/SourcesForm";
import { Check } from "@/components/Check";
import { AiUsage } from "@/components/AiUsage";
import { Nav } from "@/components/Nav";
import { disconnectGmailAction, saveSettingsAction } from "@/app/actions";
import { claimLegacyAction } from "@/app/claim-actions";

const MESSAGES: Record<string, string> = {
  google_not_configured: "Add GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET to .env first (see README).",
  google_denied: "Google access was not granted.",
  google_failed: "Connecting Gmail failed — check the server log.",
  bad_state: "That sign-in link expired. Try again.",
};

export default async function SettingsPage(props: PageProps<"/settings">) {
  return scoped(async ({ account, user }) => {
    const sp = await props.searchParams;
    const gmail = gmailAccount();
    const skills = installedSkills();
    const legacy = legacyClaimAllowed(account.provider) ? legacySummary() : null; // never offered to the guest
    const error = typeof sp.error === "string" ? MESSAGES[sp.error] : null;

    return (
      <>
        <Nav user={user} active="/settings" />
        <main className="mx-auto max-w-4xl px-4 py-8">
          <p className="kicker">Wiring</p>
          <h1 className="mb-8 text-4xl font-bold tracking-tight">SETTINGS</h1>
          {error && <p role="alert" className="card mb-6 bg-red-soft p-3 text-sm font-medium">{error}</p>}
          {sp.connected && <p role="status" className="card mb-6 bg-green-soft p-3 text-sm font-medium">Gmail connected ✓ — hit Sync inbox on the Board.</p>}

          <div className="grid gap-8 md:grid-cols-2">
            <section className="card p-5">
              <h2 className="mb-4 text-xl font-bold">✉️ Gmail</h2>
              {gmail ? (
                <>
                  <p className="mb-4">Connected as <b>{gmail}</b>. Read access to watch for job emails; compose access to create drafts and send the ones you approve.</p>
                  <div className="flex gap-2">
                    <a href="/api/google/connect" className="btn btn-sm">Reconnect</a>
                    <form action={disconnectGmailAction}><button className="btn btn-sm btn-danger">Disconnect</button></form>
                  </div>
                </>
              ) : (
                <>
                  <p className="mb-4 text-sm text-muted">Connect your inbox so confirmations and rejections update the board automatically.</p>
                  <a href="/api/google/connect" className="btn btn-primary">Connect Gmail</a>
                </>
              )}
            </section>

            <section className="card p-5">
              <h2 className="mb-4 text-xl font-bold">⚙️ Automation</h2>
              <form action={saveSettingsAction} className="flex flex-col gap-4">
                <label className="flex items-start gap-3">
                  <input type="checkbox" name="auto_reply" defaultChecked={getSetting("auto_reply") === "1"} className="mt-1 h-5 w-5 accent-ink" />
                  <span>
                    <span className="font-bold">AI drafts for recruiter emails</span>
                    <span className="block text-xs text-muted">Writes a reply as a Gmail draft and puts it in Drafts. <b>Never sends on its own</b> — you press Send. Can be overridden per job.</span>
                  </span>
                </label>
                <label>
                  <span className="label">Check inbox every (minutes)</span>
                  <input name="poll_minutes" type="number" min={2} max={120} defaultValue={getSetting("poll_minutes")} className="input" />
                </label>
                <label>
                  <span className="label">Confidence threshold (0–1)</span>
                  <input name="confidence_threshold" type="number" step="0.05" min={0} max={1} defaultValue={getSetting("confidence_threshold")} className="input" />
                  <span className="mt-1 block text-xs text-muted">Below this, emails go to “Needs a human” instead of changing the board.</span>
                </label>
                <button className="btn btn-ink btn-sm w-fit">Save</button>
              </form>
            </section>

            {legacy && (
              <section className="card p-5 md:col-span-2">
                <h2 className="mb-2 text-xl font-bold">📦 Claim old data</h2>
                <p className="mb-1 font-mono text-sm">{legacy.applications} applications · {legacy.emails} emails · {legacy.resumes} resumes</p>
                <p className="mb-4 text-sm text-muted">This was on this computer before accounts were added. Claiming moves it into this account (which must be empty) and keeps a backup copy.</p>
                <form action={claimLegacyAction}><button className="btn btn-sm">Yes, this is mine</button></form>
              </section>
            )}

            <section className="card p-5 md:col-span-2">
              <h2 className="mb-4 text-xl font-bold">🔌 Setup checklist</h2>
              <ul className="flex flex-col gap-3">
                <Check ok={linkedinConfigured()} label="LinkedIn sign-in" hint="LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET in .env" />
                <Check ok={googleConfigured()} label="Google OAuth client" hint="GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET in .env" />
                <Check ok={!!gmail} label="Gmail connected" />
                <Check ok={await aiReady()} label={provider() === "lmstudio" ? "Local AI (LM Studio)" : "Claude API"} hint={`${aiLabel()} · ${aiSetupHint()}`} />
                <Check ok={skills.length > 0} label={`ResumeSkills installed (${skills.length})`} hint={skills.length ? skills.join(", ") : "npx skills add Paramchoudhary/ResumeSkills -y"} />
              </ul>
            </section>

            <SourcesForm />
            <PrefsForm />
            <AiUsage />
          </div>
        </main>
      </>
    );
  });
}
