import { withAccount } from "@offerward/core/account";
import type { AccountRow } from "@offerward/core/accounts";
import { BANK_FIELDS, getAnswers, missingEssentials } from "@offerward/core/apply/answers";
import { canAutoApply } from "@offerward/core/ats/detect";
import { getSetting } from "@offerward/core/db";
import { addFavorite, listFavorites, removeFavorite, setFavoriteEnabled } from "@offerward/core/discovery/favorites";
import { FEED_NAMES } from "@offerward/core/discovery/feeds";
import { listPostings, type Posting, type PostingState } from "@offerward/core/discovery/postings";
import { checkNow, dismissCheckManually, markAppliedManually, queuePosting, saveAiCap, saveAnswers, savePrefs, skipPosting, validId } from "@offerward/core/engine/actions";
import { aiLimitHolds, todayDigest } from "@offerward/core/engine/pipeline";
import { DEFAULT_PREFS, dryRunDaysLeft, getPref, isDryRun, isPaused, NUMERIC_BOUNDS, prefList, setPref, type PrefKey } from "@offerward/core/engine/prefs";
import { needsYouCount } from "@offerward/core/events";
import { disconnectGmail, gmailAccount, googleAuthUrl, googleConfigured, googleExchange } from "@offerward/core/gmail";
import { aiFound, aiLabel, aiReady, provider, recheckAi } from "@offerward/core/llm";
import { listResumes, saveResume, setDefaultResume } from "@offerward/core/resumes";
import { safeUrl } from "@offerward/core/safe";
import { syncNow } from "@offerward/core/sync";
import { monthSpend } from "@offerward/core/usage";
import { listRuns } from "@offerward/core/engine/history";
import { acceptTerms, TERMS, TERMS_VERSION, termsAccepted } from "@offerward/core/terms";
import { connectGmailLoopback } from "./gmailConnect";
import type { DesktopSecret, DesktopSetting, Store } from "./store";
import type { ApiName, ApiReply } from "../shared/names";

// The only things the window can ask the main process to do. Each runs inside the local account's
// scope, checks its argument, and answers { ok, data } or { ok: false, message }: never a thrown error
// across the bridge. The posting guards are the core's (engine/actions), shared with the web app.

export type ApiDeps = {
  store: Store;
  account: () => AccountRow;
  /** Shows the system file dialog; null when the person cancels. */
  pickResumeFile: () => Promise<{ filename: string; buf: Buffer } | null>;
  openExternal: (url: string) => Promise<void> | void;
  /** Opens THIRD_PARTY_LICENSES.txt in the default text viewer; resolves to an error message, or "" on success. */
  openLicenses: () => Promise<string>;
};

const STATES: PostingState[] = ["new", "filtered", "matched", "queued", "dry_run", "applied", "needs_you", "skipped", "check_manually"];
const str = (v: unknown, max = 2000) => (typeof v === "string" ? v.slice(0, max) : "");
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What the window sees of a posting: no description or match internals. */
function view(p: Posting) {
  return {
    id: p.id, company: p.company, title: p.title, location: p.location, remote: !!p.remote, ats: p.ats,
    state: p.state, reason: p.state_reason, score: p.match_score, mode: p.mode, updatedAt: p.updated_at,
    link: safeUrl(p.url ?? p.apply_url), canApply: !!p.apply_url && canAutoApply(p.ats),
  };
}

/** The window may set only the AI keys through saveSecret; the Google pair goes through saveGoogleClient. */
const AI_SECRETS: DesktopSecret[] = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];
const GOOGLE_ID = /^[\w.-]+\.apps\.googleusercontent\.com$/;

const PREF_KEYS = (Object.keys(DEFAULT_PREFS) as PrefKey[]).filter((k) => !["dry_run_until", "paused", "search_plan", "feeds", "discover_companies", "ai_monthly_cap_usd", "terms_accepted"].includes(k));

export function createApi(deps: ApiDeps) {
  const ok = (data: unknown = null): ApiReply => ({ ok: true, data });
  const fail = (message: string): ApiReply => ({ ok: false, message });
  let connecting: Promise<void> | null = null;

  const handlers = {
    async status() {
      // Labels, not field keys: the window shows them as they appear on the Answers screen.
      const missing = missingEssentials().map((k) => BANK_FIELDS.find((f) => f.key === k)?.label ?? k);
      const ready = await aiReady();
      const hasResume = listResumes().length > 0;
      return ok({
        paused: isPaused(), dryRun: isDryRun(), dryRunDaysLeft: dryRunDaysLeft(), digest: todayDigest(),
        needsYou: needsYouCount(), missing, aiReady: ready, aiLimit: aiLimitHolds(), hasResume,
        followed: listFavorites().length, setupDone: ready && hasResume && missing.length === 0, termsAccepted: termsAccepted(),
      });
    },
    async postings(arg: unknown) {
      const state = obj(arg).state;
      const filter = STATES.includes(state as PostingState) ? (state as PostingState) : undefined;
      return ok(listPostings(filter, 300).map(view));
    },
    async needsYou() {
      return ok([...listPostings("needs_you", 100), ...listPostings("check_manually", 100)].map(view));
    },
    async favorites() {
      return ok(listFavorites());
    },
    async answers() {
      return ok({ fields: BANK_FIELDS, values: getAnswers() });
    },
    async prefs() {
      return ok({
        values: Object.fromEntries(PREF_KEYS.map((k) => [k, getPref(k)])), bounds: NUMERIC_BOUNDS,
        feeds: FEED_NAMES, enabledFeeds: prefList("feeds"), discoverCompanies: getPref("discover_companies") === "1",
        aiCap: getPref("ai_monthly_cap_usd"), monthSpend: monthSpend(),
      });
    },
    async setup() {
      const s = deps.store;
      const ready = await aiReady(); // first: it looks again for what's installed, which provider() then reads
      return ok({
        provider: provider(), aiLabel: aiLabel(), aiReady: ready, found: aiFound(), secrets: s.secretsSet(), settings: s.settings(), problem: s.problem(),
        resumes: listResumes().map((r) => ({ id: r.id, filename: r.filename, isDefault: !!r.is_default })),
      });
    },

    async checkNow() {
      const r = await checkNow();
      return r.ok ? ok(r.message) : fail(r.message);
    },
    async setPaused(arg: unknown) {
      setPref("paused", obj(arg).paused === true ? "1" : "0");
      return ok();
    },
    async endDryRun() {
      setPref("dry_run_until", new Date().toISOString());
      return ok();
    },
    async queue(arg: unknown) {
      const { id, live } = obj(arg);
      return queuePosting(id, live === true) ? ok() : fail("This job can't be queued now: it may be applied already, being filled, or on a site the app can't fill.");
    },
    async skip(arg: unknown) {
      return skipPosting(obj(arg).id) ? ok() : fail("This job can't be skipped: it may have been submitted already.");
    },
    async markApplied(arg: unknown) {
      return markAppliedManually(obj(arg).id) ? ok() : fail("This job can't be marked applied from its current state.");
    },
    async dismiss(arg: unknown) {
      return dismissCheckManually(obj(arg).id) ? ok() : fail("Only a job waiting for you to check can be dismissed.");
    },
    async addFavorite(arg: unknown) {
      const a = obj(arg);
      try {
        const f = await addFavorite(str(a.company, 200).trim(), str(a.careersUrl, 2000));
        return ok(`Following ${f.company} on ${f.ats} (${f.board})`);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
    async removeFavorite(arg: unknown) {
      const id = obj(arg).id;
      if (!validId(id)) return fail("Unknown company.");
      removeFavorite(id);
      return ok();
    },
    async toggleFavorite(arg: unknown) {
      const { id, enabled } = obj(arg);
      if (!validId(id)) return fail("Unknown company.");
      setFavoriteEnabled(id, enabled === true);
      return ok();
    },
    async saveAnswers(arg: unknown) {
      saveAnswers(obj(arg));
      return ok("Answers saved");
    },
    async savePrefs(arg: unknown) {
      savePrefs(obj(arg));
      return ok("Preferences saved");
    },
    async saveSources(arg: unknown) {
      const a = obj(arg);
      const feeds = Array.isArray(a.feeds) ? FEED_NAMES.filter((n) => (a.feeds as unknown[]).includes(n)) : [];
      setPref("feeds", feeds.join(", "));
      setPref("discover_companies", a.discoverCompanies === true ? "1" : "0");
      return ok("Sources saved");
    },
    async saveAiCap(arg: unknown) {
      const r = saveAiCap(obj(arg).value);
      return r.ok ? ok(r.message) : fail(r.message);
    },
    async saveSecret(arg: unknown) {
      const { name, value } = obj(arg);
      if (!(AI_SECRETS as unknown[]).includes(name)) return fail("Unknown key name.");
      try {
        deps.store.setSecret(name as DesktopSecret, str(value, 500));
        return ok(str(value).trim() ? "Key saved in your Keychain." : "Key removed.");
      } catch (e) {
        return fail(errMsg(e));
      }
    },
    async saveSettings(arg: unknown) {
      try {
        deps.store.setSettings(obj(arg) as Partial<Record<DesktopSetting, string>>);
        return ok("Settings saved");
      } catch (e) {
        return fail(errMsg(e));
      }
    },
    async pickResume() {
      const file = await deps.pickResumeFile();
      if (!file) return ok(null);
      try {
        await saveResume(file.filename, file.buf);
        return ok(`Added ${file.filename}${listResumes().length === 1 ? " as your default resume" : ""}.`);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
    async setDefaultResume(arg: unknown) {
      const id = obj(arg).id;
      if (!validId(id) || !listResumes().some((r) => r.id === id)) return fail("Unknown resume.");
      setDefaultResume(id);
      return ok();
    },
    async openLink(arg: unknown) {
      const url = safeUrl(str(obj(arg).url));
      if (!url || !url.startsWith("https://")) return fail("Only https links open.");
      await deps.openExternal(url);
      return ok();
    },

    async gmail() {
      return ok({ configured: googleConfigured(), account: gmailAccount(), lastSync: getSetting("last_sync_at") || null, connecting: !!connecting });
    },
    async terms() {
      return ok({ ...TERMS, version: TERMS_VERSION, accepted: termsAccepted() });
    },
    async acceptTerms(arg: unknown) {
      // The window sends the version it showed: accepting an older notice than the current one does nothing.
      if (obj(arg).version !== TERMS_VERSION) return fail("The notice changed while it was open. Read it again, then accept.");
      acceptTerms();
      return ok("Thanks. Offerward can now fill and send applications, starting with a 7-day dry run.");
    },
    async recheckAi() {
      await recheckAi();
      const { local, claudeSignIn } = aiFound();
      const names = [claudeSignIn && "a Claude sign-in", local && `${local.kind === "ollama" ? "Ollama" : "LM Studio"} with ${local.model}`].filter(Boolean);
      return ok(names.length ? `Found ${names.join(" and ")}.` : "Nothing found on this Mac. Start LM Studio or Ollama with a model loaded, or sign in with ant auth login.");
    },
    async openLicenses() {
      const err = await deps.openLicenses();
      return err ? fail(`Couldn't open the license list: ${err}`) : ok();
    },
    async history() {
      return ok(listRuns(200));
    },
    async saveGoogleClient(arg: unknown) {
      const a = obj(arg);
      const id = str(a.clientId, 300).trim();
      const secret = str(a.clientSecret, 300).trim();
      if (id && !GOOGLE_ID.test(id)) return fail("That isn't a Google client ID: it ends in .apps.googleusercontent.com.");
      if (!!id !== !!secret) return fail("Enter both the client ID and the client secret (or clear both).");
      try {
        deps.store.setSecret("GOOGLE_CLIENT_ID", id);
        deps.store.setSecret("GOOGLE_CLIENT_SECRET", secret);
        return ok(id ? "Google client saved in your Keychain." : "Google client removed.");
      } catch (e) {
        return fail(errMsg(e));
      }
    },
    async connectGmail() {
      if (!googleConfigured()) return fail("Save your Google client ID and secret first.");
      if (connecting) return fail("A Gmail sign-in is already waiting in your browser.");
      const account = deps.account();
      // The exchange runs from the loopback server's request, outside this call's scope: scope it again.
      connecting = connectGmailLoopback({
        authUrl: googleAuthUrl,
        exchange: (code, lb) => withAccount(account, () => googleExchange(code, lb)),
        open: deps.openExternal,
      });
      try {
        await connecting;
        return ok(`Gmail connected: ${gmailAccount() ?? "your account"}. The inbox syncs in the background.`);
      } catch (e) {
        return fail(errMsg(e));
      } finally {
        connecting = null;
      }
    },
    async disconnectGmail() {
      disconnectGmail();
      return ok("Gmail disconnected. To remove Offerward's access completely, also remove it at myaccount.google.com/permissions.");
    },
    async syncInbox() {
      if (!gmailAccount()) return fail("Connect Gmail first.");
      try {
        const r = await syncNow();
        const what = `${r.classified} job emails read, ${r.created} new and ${r.updated} updated applications, ${r.alertJobs} jobs from alerts`;
        return r.errors.length ? fail(`Synced with problems (${what}): ${r.errors.slice(0, 2).join("; ")}`) : ok(`Inbox synced: ${what}${r.remaining ? `; ${r.remaining} more next time` : ""}.`);
      } catch (e) {
        return fail(errMsg(e));
      }
    },
  } satisfies Record<ApiName, (arg: unknown) => Promise<ApiReply>>;

  return handlers;
}

/** Run one named call in the local account's scope. Unknown names and thrown errors become { ok: false }. */
export async function callApi(api: ReturnType<typeof createApi>, account: AccountRow, name: unknown, arg: unknown): Promise<ApiReply> {
  if (typeof name !== "string" || !Object.hasOwn(api, name)) return { ok: false, message: "Unknown request." };
  try {
    return await withAccount(account, () => api[name as ApiName](arg));
  } catch (e) {
    console.error(`[offerward-desktop] ${name} failed:`, errMsg(e));
    return { ok: false, message: `That didn't work: ${errMsg(e)}` };
  }
}
