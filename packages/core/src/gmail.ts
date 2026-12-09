import { Auth, google, gmail_v1 } from "googleapis";
import { coreConfig, secret } from "./config";
import { get, run } from "./db";
import { headerSafe } from "./safe";
import { htmlToText } from "./text";

// readonly: watch the inbox. compose: create drafts and send them (only when the user clicks Send).
const SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "openid",
  "email",
];

export function googleConfigured(): boolean {
  return !!(secret("GOOGLE_CLIENT_ID") && secret("GOOGLE_CLIENT_SECRET"));
}

function oauthClient() {
  return new google.auth.OAuth2(
    secret("GOOGLE_CLIENT_ID"),
    secret("GOOGLE_CLIENT_SECRET"),
    `${coreConfig().appUrl}/api/google/callback`,
  );
}

/**
 * A desktop app signs in through its own loopback address (Google's "Desktop app" clients accept any
 * 127.0.0.1 port) with PKCE; the web app uses its registered callback. Same scopes either way.
 */
export type LoopbackSignIn = { redirectUri: string; codeChallenge: string };

export function googleAuthUrl(state: string, loopback?: LoopbackSignIn): string {
  return oauthClient().generateAuthUrl({
    access_type: "offline",
    prompt: "consent", // always return a refresh token
    scope: SCOPES,
    state,
    ...(loopback ? { redirect_uri: loopback.redirectUri, code_challenge: loopback.codeChallenge, code_challenge_method: Auth.CodeChallengeMethod.S256 } : {}),
  });
}

type TokenRow = {
  access_token: string | null;
  refresh_token: string | null;
  expiry: number | null;
  account_email: string | null;
};

function saveTokens(t: { access_token?: string | null; refresh_token?: string | null; expiry_date?: number | null; scope?: string | null }, email?: string | null) {
  run(
    `INSERT INTO oauth_tokens(provider, access_token, refresh_token, expiry, scope, account_email)
     VALUES('google', ?, ?, ?, ?, ?)
     ON CONFLICT(provider) DO UPDATE SET
       access_token = excluded.access_token,
       refresh_token = COALESCE(excluded.refresh_token, oauth_tokens.refresh_token),
       expiry = excluded.expiry,
       scope = COALESCE(excluded.scope, oauth_tokens.scope),
       account_email = COALESCE(excluded.account_email, oauth_tokens.account_email)`,
    t.access_token ?? null,
    t.refresh_token ?? null,
    t.expiry_date ?? null,
    t.scope ?? null,
    email ?? null,
  );
}

export async function googleExchange(code: string, loopback?: { redirectUri: string; codeVerifier: string }) {
  const client = oauthClient();
  const { tokens } = await client.getToken(loopback ? { code, codeVerifier: loopback.codeVerifier, redirect_uri: loopback.redirectUri } : { code });
  client.setCredentials(tokens);
  const profile = await google.gmail({ version: "v1", auth: client }).users.getProfile({ userId: "me" });
  saveTokens(tokens, profile.data.emailAddress);
}

export function gmailAccount(): string | null {
  const row = get<TokenRow>("SELECT * FROM oauth_tokens WHERE provider = 'google'");
  return row?.refresh_token ? (row.account_email ?? "connected") : null;
}

export function disconnectGmail() {
  run("DELETE FROM oauth_tokens WHERE provider = 'google'");
}

function gmail(): gmail_v1.Gmail {
  const row = get<TokenRow>("SELECT * FROM oauth_tokens WHERE provider = 'google'");
  if (!row?.refresh_token) throw new Error("Gmail is not connected");
  const client = oauthClient();
  client.setCredentials({
    access_token: row.access_token,
    refresh_token: row.refresh_token,
    expiry_date: row.expiry,
  });
  client.on("tokens", (t) => saveTokens(t));
  return google.gmail({ version: "v1", auth: client });
}

// ---------- reading ----------

export type ParsedMessage = {
  id: string;
  threadId: string;
  rfcMessageId: string | null;
  references: string | null;
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
  body: string;
};

function header(msg: gmail_v1.Schema$Message, name: string): string {
  return msg.payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";
}

function decode(data: string | null | undefined): string {
  return data ? Buffer.from(data, "base64url").toString("utf8") : "";
}

export function extractBody(part: gmail_v1.Schema$MessagePart | undefined): string {
  if (!part) return "";
  let plain = "";
  let html = "";
  const walk = (p: gmail_v1.Schema$MessagePart) => {
    if (p.mimeType === "text/plain" && p.body?.data && !plain) plain = decode(p.body.data);
    else if (p.mimeType === "text/html" && p.body?.data && !html) html = decode(p.body.data);
    p.parts?.forEach(walk);
  };
  walk(part);
  return plain || htmlToText(html, { decodeEscaped: false });
}

function parse(msg: gmail_v1.Schema$Message): ParsedMessage {
  return {
    id: msg.id!,
    threadId: msg.threadId!,
    rfcMessageId: header(msg, "Message-ID") || null,
    references: header(msg, "References") || null,
    from: header(msg, "From"),
    to: header(msg, "To"),
    subject: header(msg, "Subject"),
    date: new Date(Number(msg.internalDate ?? Date.now())).toISOString(),
    snippet: msg.snippet ?? "",
    body: extractBody(msg.payload),
  };
}

// Prefilter so we only pay to classify job-related mail.
const JOB_QUERY = [
  "(",
  '"thank you for applying" OR "thanks for applying" OR "application received" OR "your application"',
  'OR "we received your application" OR "application for" OR interview OR "next steps"',
  'OR unfortunately OR "not moving forward" OR "other candidates" OR "offer letter"',
  "OR recruiter OR opportunity OR role OR position",
  "OR from:greenhouse.io OR from:lever.co OR from:myworkday.com OR from:ashbyhq.com",
  "OR from:smartrecruiters.com OR from:icims.com OR from:jobvite.com OR from:linkedin.com",
  ")",
  "-category:promotions -category:social -from:me",
].join(" ");

export async function searchJobMessageIds(afterEpochSec: number, max = 200): Promise<string[]> {
  const g = gmail();
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const res = await g.users.messages.list({
      userId: "me",
      q: `${JOB_QUERY} after:${afterEpochSec}`,
      maxResults: Math.min(100, max - ids.length),
      pageToken,
    });
    res.data.messages?.forEach((m) => m.id && ids.push(m.id));
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken && ids.length < max);
  return ids;
}

export async function getMessage(id: string): Promise<ParsedMessage> {
  const res = await gmail().users.messages.get({ userId: "me", id, format: "full" });
  return parse(res.data);
}

export async function getThread(threadId: string): Promise<ParsedMessage[]> {
  const res = await gmail().users.threads.get({ userId: "me", id: threadId, format: "full" });
  return (res.data.messages ?? []).map(parse);
}

// ---------- writing (drafts + explicit send) ----------

function encodeHeader(value: string): string {
  return /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value).toString("base64")}?=`;
}

export function buildRaw(opts: { to: string; subject: string; body: string; inReplyTo?: string | null; references?: string | null }): string {
  const lines = [
    `To: ${headerSafe(opts.to)}`,
    `Subject: ${encodeHeader(headerSafe(opts.subject))}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
  ];
  if (opts.inReplyTo) {
    lines.push(`In-Reply-To: ${headerSafe(opts.inReplyTo)}`);
    lines.push(`References: ${headerSafe([opts.references, opts.inReplyTo].filter(Boolean).join(" "))}`);
  }
  return Buffer.from(`${lines.join("\r\n")}\r\n\r\n${opts.body}`).toString("base64url");
}

export async function createDraft(opts: { threadId: string; to: string; subject: string; body: string; inReplyTo?: string | null; references?: string | null }): Promise<string> {
  const res = await gmail().users.drafts.create({
    userId: "me",
    requestBody: { message: { threadId: opts.threadId, raw: buildRaw(opts) } },
  });
  return res.data.id!;
}

export async function updateDraft(draftId: string, opts: { threadId: string; to: string; subject: string; body: string; inReplyTo?: string | null; references?: string | null }) {
  await gmail().users.drafts.update({
    userId: "me",
    id: draftId,
    requestBody: { message: { threadId: opts.threadId, raw: buildRaw(opts) } },
  });
}

/** Sends an existing Gmail draft. Only ever called from the user's explicit Send click. */
export async function sendDraft(draftId: string) {
  await gmail().users.drafts.send({ userId: "me", requestBody: { id: draftId } });
}

export async function deleteDraft(draftId: string) {
  await gmail().users.drafts.delete({ userId: "me", id: draftId });
}
