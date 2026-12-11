import { NextResponse } from "next/server";
import { googleExchange } from "@offerward/core/gmail";
import { checkOAuthState, scoped } from "@/lib/session";

export async function GET(req: Request) {
  return scoped(async () => {
    const url = new URL(req.url);
    const back = (q: string) => NextResponse.redirect(new URL(`/settings?${q}`, req.url));
    if (url.searchParams.get("error")) return back("error=google_denied");
    if (!(await checkOAuthState("google", url.searchParams.get("state")))) return back("error=bad_state");
    try {
      await googleExchange(url.searchParams.get("code") ?? ""); // saves tokens into this account's app.db
      return back("connected=1");
    } catch (err) {
      console.error(err);
      return back("error=google_failed");
    }
  });
}
