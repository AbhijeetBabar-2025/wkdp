import { withAccount } from "@offerward/core/account";
import { findOrCreateAccount, type AccountRow } from "@offerward/core/accounts";
import { get, run } from "@offerward/core/db";

// The desktop build has no sign-in: one local account, created on first start. The person's real
// contact details live in the answers bank, as on the web.
export const LOCAL_EMAIL = "local@desktop";

export function localAccount(): AccountRow {
  const a = findOrCreateAccount({ email: LOCAL_EMAIL, provider: "guest" });
  withAccount(a, () => {
    if (!get("SELECT id FROM user LIMIT 1")) run("INSERT INTO user(name, email) VALUES(?, NULL)", "Me");
  });
  return a;
}
