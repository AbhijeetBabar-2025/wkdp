import { NextResponse } from "next/server";
import { linkedinExchange } from "@offerward/core/linkedin";
import { checkOAuthState } from "@/lib/session";
import { completeSignIn } from "@/lib/signin";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const fail = (code: string) => NextResponse.redirect(new URL(`/login?error=${code}`, req.url));
  if (url.searchParams.get("error")) return fail("linkedin_denied");
  if (!(await checkOAuthState("linkedin", url.searchParams.get("state")))) return fail("bad_state");
  const code = url.searchParams.get("code");
  if (!code) return fail("missing_code");

  try {
    const p = await linkedinExchange(code);
    if (!p.email || p.email_verified !== true) return fail("no_verified_email");
    return NextResponse.redirect(new URL(await completeSignIn({ email: p.email, provider: "linkedin", sub: p.sub, name: p.name, picture: p.picture }), req.url));
  } catch (err) {
    console.error(err);
    return fail("linkedin_failed");
  }
}
