import { NextResponse } from "next/server";
import { completeSignIn, localSignInEnabled } from "@/lib/signin";

// Demo and tests only (LOCAL_SIGNIN=1): one shared guest account, no email verification.
export async function POST(req: Request) {
  if (!localSignInEnabled()) return new Response("Not found", { status: 404 });
  const next = await completeSignIn({ email: "guest@local", provider: "guest", name: "Guest" });
  return NextResponse.redirect(new URL(next, req.url), 303);
}
