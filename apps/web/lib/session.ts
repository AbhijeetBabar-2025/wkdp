import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import crypto from "node:crypto";
import { withAccount } from "@offerward/core/account";
import { accountForSession, createSession, type AccountRow } from "@offerward/core/accounts";
import { get } from "@offerward/core/db";
import type { User } from "@offerward/core/profile";
import { ensureProfile } from "./profile";

export type { User };
export const SESSION_COOKIE = "jh_session";

export async function setSessionCookie(accountId: number) {
  const { token, expiresAt } = createSession(accountId);
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: false, path: "/", expires: new Date(expiresAt) });
}

/** The signed-in account for this request (validated against accounts.db), once per request. */
export const sessionAccount = cache(async (): Promise<AccountRow | null> => accountForSession((await cookies()).get(SESSION_COOKIE)?.value));

export async function requireAccount(): Promise<AccountRow> {
  const account = await sessionAccount();
  if (!account) redirect("/login");
  return account;
}

const profile = () => get<User>("SELECT * FROM user ORDER BY id LIMIT 1");

/** The account's profile row; a missing one (an interrupted sign-in) is created here, never bounced to /login (that would loop). */
function profileFor(account: AccountRow): User {
  let user = profile();
  if (!user) {
    ensureProfile({ email: account.email });
    user = profile();
  }
  return user!;
}

/**
 * Run fn inside the signed-in account's scope: every core call it makes (and everything it awaits) hits that
 * account's database. Every page, core-touching server component, server action and route wraps its body in this.
 */
export async function scoped<T>(fn: (ctx: { account: AccountRow; user: User }) => T | Promise<T>): Promise<T> {
  const account = await requireAccount();
  return withAccount(account, async () => {
    return fn({ account, user: profileFor(account) });
  });
}

/** scoped() for API routes: 401 instead of a redirect. */
export async function scopedApi(fn: (ctx: { account: AccountRow; user: User }) => Response | Promise<Response>): Promise<Response> {
  const account = await sessionAccount();
  if (!account) return new Response("Unauthorized", { status: 401 });
  return withAccount(account, async () => {
    return fn({ account, user: profileFor(account) });
  });
}

/** OAuth `state` helpers — a random nonce stored in a short-lived cookie. */
export async function newOAuthState(name: string): Promise<string> {
  const state = crypto.randomBytes(16).toString("hex");
  (await cookies()).set(`jh_state_${name}`, state, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600 });
  return state;
}

export async function checkOAuthState(name: string, state: string | null): Promise<boolean> {
  const jar = await cookies();
  const expected = jar.get(`jh_state_${name}`)?.value;
  jar.delete(`jh_state_${name}`);
  return !!state && !!expected && state === expected;
}
