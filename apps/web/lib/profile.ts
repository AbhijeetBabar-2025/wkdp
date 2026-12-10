import { get, run } from "@offerward/core/db";

export const localSignInEnabled = () => process.env.LOCAL_SIGNIN === "1";

/** The account's single profile row (its own app.db): created on first sign-in, refreshed after. Call inside withAccount. */
export function ensureProfile(p: { email: string; name?: string | null; picture?: string | null }) {
  const existing = get<{ id: number }>("SELECT id FROM user ORDER BY id LIMIT 1");
  if (!existing) run("INSERT INTO user(name, email, picture) VALUES(?, ?, ?)", p.name ?? p.email, p.email, p.picture ?? null);
  else run("UPDATE user SET name = COALESCE(?, name), email = ?, picture = COALESCE(?, picture) WHERE id = ?", p.name ?? null, p.email, p.picture ?? null, existing.id);
}
