import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { signOut } from "@offerward/core/lifecycle";
import { SESSION_COOKIE } from "@/lib/session";

export async function POST(req: Request) {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  jar.delete(SESSION_COOKIE);
  try {
    if (token) await signOut(token); // last session: waits for an in-flight submit, then closes the account's DB
  } catch (e) {
    // Never leak the token; the browser must still be cleared.
    console.error("logout: signOut failed:", e instanceof Error ? e.name : "error");
  }
  const res = NextResponse.redirect(new URL("/login", req.url), 303);
  res.headers.set("Clear-Site-Data", '"cache", "storage"');
  res.headers.set("Cache-Control", "no-store");
  return res;
}
