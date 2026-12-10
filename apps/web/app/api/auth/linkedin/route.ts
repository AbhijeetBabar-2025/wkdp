import { NextResponse } from "next/server";
import { linkedinAuthUrl, linkedinConfigured } from "@offerward/core/linkedin";
import { newOAuthState } from "@/lib/session";

export async function GET(req: Request) {
  if (!linkedinConfigured()) return NextResponse.redirect(new URL("/login?error=linkedin_not_configured", req.url));
  return NextResponse.redirect(linkedinAuthUrl(await newOAuthState("linkedin")));
}
