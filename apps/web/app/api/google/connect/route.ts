import { NextResponse } from "next/server";
import { googleAuthUrl, googleConfigured } from "@offerward/core/gmail";
import { newOAuthState, scoped } from "@/lib/session";

export async function GET(req: Request) {
  return scoped(async () => {
    if (!googleConfigured()) return NextResponse.redirect(new URL("/settings?error=google_not_configured", req.url));
    return NextResponse.redirect(googleAuthUrl(await newOAuthState("google")));
  });
}
