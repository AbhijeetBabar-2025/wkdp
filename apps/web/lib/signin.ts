import { withAccount } from "@offerward/core/account";
import { findOrCreateAccount, type Provider } from "@offerward/core/accounts";
import { legacyClaimAllowed, legacyPending } from "@offerward/core/legacy";
import { startAccount } from "@offerward/core/lifecycle";
import { ensureProfile, localSignInEnabled } from "./profile";
import { setSessionCookie } from "./session";

export { ensureProfile, localSignInEnabled };

/** Shared by every provider once it has a verified email. Returns where to send the browser next. */
export async function completeSignIn(p: { email: string; provider: Provider; sub?: string | null; name?: string | null; picture?: string | null }): Promise<string> {
  const account = findOrCreateAccount({ email: p.email, provider: p.provider, sub: p.sub });
  withAccount(account, () => ensureProfile({ email: account.email, name: p.name, picture: p.picture }));
  await setSessionCookie(account.id);
  startAccount(account);
  if (legacyClaimAllowed(account.provider) && legacyPending()) return "/claim";
  return account.created ? "/profile" : "/";
}
