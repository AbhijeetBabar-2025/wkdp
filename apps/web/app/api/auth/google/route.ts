import { NextResponse } from "next/server";
import { googleSignInConfigured, googleSignInUrl } from "@offerward/core/googleSignIn";
import { newOAuthState } from "@/lib/session";

export async function GET(req: Request) {
  if (!googleSignInConfigured()) return NextResponse.redirect(new URL("/login?error=google_not_configured", req.url));
  return NextResponse.redirect(googleSignInUrl(await newOAuthState("google_signin")));
}
