import { NextResponse } from "next/server";
import { completeSignIn, localSignInEnabled } from "@/lib/signin";

// e2e only: sign in as a named account without OAuth. Needs BOTH LOCAL_SIGNIN=1 and E2E_ACCOUNTS=1.
export async function POST(req: Request) {
  if (!localSignInEnabled() || process.env.E2E_ACCOUNTS !== "1") return new Response("Not found", { status: 404 });
  const email = String((await req.formData()).get("email") ?? "").trim();
  if (!/^[^@\s]+@e2e\.test$/.test(email)) return new Response("Bad request", { status: 400 });
  return NextResponse.redirect(new URL(await completeSignIn({ email, provider: "test", name: email.split("@")[0] }), req.url), 303);
}
