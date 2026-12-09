import { google } from "googleapis";
import { coreConfig, requireSecret, secret } from "./config";

// Sign-in only: proves who the person is. Separate from the Gmail connect flow, which runs later inside the account.
const SCOPES = ["openid", "email", "profile"];

export interface VerifiedIdentity { sub: string; email: string; name: string | null; picture: string | null }
export type IdTokenVerifier = (code: string) => Promise<{ sub?: string; email?: string; email_verified?: boolean; name?: string; picture?: string } | undefined>;

const client = () =>
  new google.auth.OAuth2(secret("GOOGLE_CLIENT_ID"), secret("GOOGLE_CLIENT_SECRET"), `${coreConfig().appUrl}/api/auth/google/callback`);

export function googleSignInConfigured(): boolean {
  return !!(secret("GOOGLE_CLIENT_ID") && secret("GOOGLE_CLIENT_SECRET"));
}

export function googleSignInUrl(state: string): string {
  return client().generateAuthUrl({ scope: SCOPES, state, prompt: "select_account" });
}

const verifyWithGoogle: IdTokenVerifier = async (code) => {
  const c = client();
  const { tokens } = await c.getToken(code);
  if (!tokens.id_token) return undefined;
  const ticket = await c.verifyIdToken({ idToken: tokens.id_token, audience: requireSecret("GOOGLE_CLIENT_ID") });
  return ticket.getPayload();
};

export async function googleSignInExchange(code: string, verify: IdTokenVerifier = verifyWithGoogle): Promise<VerifiedIdentity> {
  const p = await verify(code);
  if (!p?.sub || !p.email || p.email_verified !== true) throw new Error("No verified email");
  return { sub: p.sub, email: p.email, name: p.name ?? null, picture: p.picture ?? null };
}
