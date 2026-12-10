import { redirect } from "next/navigation";
import { sessionAccount } from "@/lib/session";
import { linkedinConfigured } from "@offerward/core/linkedin";
import { googleSignInConfigured } from "@offerward/core/googleSignIn";
import { localSignInEnabled } from "@/lib/profile";

const ERRORS: Record<string, string> = {
  linkedin_not_configured: "Add LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET to .env first (see README).",
  linkedin_denied: "LinkedIn sign-in was cancelled.",
  bad_state: "Sign-in expired — try again.",
  linkedin_failed: "LinkedIn sign-in failed. Check the server log.",
  no_verified_email: "That account didn't share a verified email address, so it can't open a Offerward account.",
  google_not_configured: "Add GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET to .env first (see README).",
  google_denied: "Google sign-in was cancelled.",
  google_failed: "Google sign-in failed. Check the server log.",
  missing_code: "LinkedIn didn't return a code — try again.",
};

export default async function LoginPage(props: PageProps<"/login">) {
  if (await sessionAccount()) redirect("/");
  const { error } = await props.searchParams;
  const hasLinkedIn = linkedinConfigured();

  return (
    <main className="grid min-h-screen place-items-center px-4 py-10">
      <div className="w-full max-w-md">
        <p className="kicker mb-3">Local · Private · Yours</p>
        <h1 className="mb-2 text-5xl leading-[0.95] font-bold tracking-tight">
          THE JOB
          <br />
          HUNT <span className="bg-mustard px-1">HQ</span>
        </h1>
        <p className="mb-8 text-lg text-muted">
          Track every application. Watch your inbox. Bury rejections 🪦, stack the loot 💰.
        </p>

        <div className="card p-6">
          {typeof error === "string" && ERRORS[error] && (
            <p role="alert" className="mb-4 border-[3px] border-ink bg-red-soft p-3 text-sm font-medium">
              {ERRORS[error]}
            </p>
          )}
          <a href="/api/auth/linkedin" className="btn w-full bg-[#0a66c2] text-white" aria-disabled={!hasLinkedIn}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <path d="M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28ZM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13ZM7.12 20.45H3.56V9h3.56v11.45ZM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0Z" />
            </svg>
            Sign in with LinkedIn
          </a>
          <a href="/api/auth/google" className="btn mt-3 w-full bg-white" aria-disabled={!googleSignInConfigured()}>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
              <path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.45a5.5 5.5 0 0 1-2.39 3.62v3h3.87c2.27-2.09 3.57-5.17 3.57-8.81Z" />
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3A7.2 7.2 0 0 1 12 19.25a7.2 7.2 0 0 1-6.76-4.97H1.24v3.09A12 12 0 0 0 12 24Z" />
              <path fill="#FBBC05" d="M5.24 14.28a7.2 7.2 0 0 1 0-4.56V6.63H1.24a12 12 0 0 0 0 10.74l4-3.09Z" />
              <path fill="#EA4335" d="M12 4.75c1.76 0 3.34.61 4.59 1.8l3.44-3.44A11.5 11.5 0 0 0 12 0 12 12 0 0 0 1.24 6.63l4 3.09A7.2 7.2 0 0 1 12 4.75Z" />
            </svg>
            Sign in with Google
          </a>
          {localSignInEnabled() && (
            <>
              <p className="mt-4 text-sm text-muted">Demo mode: a shared guest space, not tied to any email.</p>
              <form action="/api/auth/local" method="post" className="mt-3">
                <button className="btn w-full">Continue locally →</button>
              </form>
            </>
          )}
        </div>
        <p className="mt-6 font-mono text-xs text-muted">
          Runs on your machine. Emails are only ever sent when you press Send.
        </p>
      </div>
    </main>
  );
}
