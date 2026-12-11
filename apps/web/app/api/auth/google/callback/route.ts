import { NextResponse } from "next/server";
import { googleSignInExchange } from "@offerward/core/googleSignIn";
import { checkOAuthState } from "@/lib/session";
import { completeSignIn } from "@/lib/signin";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const fail = (code: string) => NextResponse.redirect(new URL(`/login?error=${code}`, req.url));
  if (url.searchParams.get("error")) return fail("google_denied");
  if (!(await checkOAuthState("google_signin", url.searchParams.get("state")))) return fail("bad_state");
  const code = url.searchParams.get("code");
  if (!code) return fail("missing_code");
  try {
    const id = await googleSignInExchange(code);
    return NextResponse.redirect(new URL(await completeSignIn({ email: id.email, provider: "google", sub: id.sub, name: id.name, picture: id.picture }), req.url));
  } catch (err) {
    console.error("[auth] google sign-in failed:", err instanceof Error ? err.message : err);
    return fail(err instanceof Error && err.message === "No verified email" ? "no_verified_email" : "google_failed");
  }
}
