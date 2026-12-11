import { redirect } from "next/navigation";
import { legacyClaimAllowed, legacySummary } from "@offerward/core/legacy";
import { scoped } from "@/lib/session";
import { claimLegacyAction, declineLegacyAction } from "@/app/claim-actions";

export default async function ClaimPage(props: PageProps<"/claim">) {
  return scoped(async ({ account }) => {
    const summary = legacyClaimAllowed(account.provider) ? legacySummary() : null; // the guest is never offered the claim
    if (!summary) redirect("/");
    const { error } = await props.searchParams;

    return (
      <main className="grid min-h-screen place-items-center px-4 py-10">
        <div className="card w-full max-w-md p-6">
          <p className="kicker mb-2">Before you start</p>
          <h1 className="mb-3 text-3xl font-bold tracking-tight">Existing data found</h1>
          {error === "has_data" && (
            <p role="alert" className="mb-4 border-[3px] border-ink bg-red-soft p-3 text-sm font-medium">
              This account already has its own data (applications, answers, favorites or preferences), so the old data can&apos;t be moved into it. Sign in with an account that has no data yet to claim it.
            </p>
          )}
          {error === "busy" && (
            <p role="alert" className="mb-4 border-[3px] border-ink bg-red-soft p-3 text-sm font-medium">
              Couldn&apos;t move the data. Nothing was changed; check the server log and try again.
            </p>
          )}
          <p className="mb-2 font-mono text-sm">
            {summary.applications} applications · {summary.emails} emails · {summary.resumes} resumes
          </p>
          <p className="mb-5">This data was on this computer before accounts were added. Is it yours?</p>
          <div className="flex gap-3">
            <form action={claimLegacyAction}><button className="btn btn-primary">Yes, this is mine</button></form>
            <form action={declineLegacyAction}><button className="btn">No, start fresh</button></form>
          </div>
          <p className="mt-4 text-xs text-muted">Nothing is deleted. Choosing Yes moves it into your account and keeps a backup copy.</p>
        </div>
      </main>
    );
  });
}
