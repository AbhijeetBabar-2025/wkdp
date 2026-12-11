import Link from "next/link";
import { scoped } from "@/lib/session";
import { targetTitles } from "@offerward/core/engine/prefs";
import { listFavorites, MAX_FAVORITES } from "@offerward/core/discovery/favorites";
import { Nav } from "@/components/Nav";
import { ResultForm } from "@/components/ResultForm";
import { CheckNowButton } from "@/components/CheckNowButton";
import { addFavoriteAction, removeFavoriteAction, toggleFavoriteAction } from "@/app/engine-actions";

export default async function FavoritesPage() {
  return scoped(async ({ user }) => {
    const favorites = listFavorites();
    const target = targetTitles();
    return (
      <>
        <Nav user={user} active="/favorites" />
        <main className="mx-auto max-w-4xl px-4 py-8">
          <p className="kicker">Dream list</p>
          <h1 className="mb-2 text-4xl font-bold tracking-tight">FAVORITES</h1>
          <p className="mb-6 max-w-2xl text-muted">Up to {MAX_FAVORITES} companies. Paste their careers page or job-board URL — Greenhouse, Lever and Ashby are supported. New jobs are checked every 6 hours.</p>

          <section className="card mb-8 bg-blue-soft p-5" aria-label="Auto-applying for">
            <h2 className="mb-2 text-lg font-bold">Auto-applying for</h2>
            {target.titles.length ? (
              <ul className="mb-2 flex flex-wrap gap-2">
                {target.titles.map((t) => (
                  <li key={t} className="tag bg-white capitalize">{t}</li>
                ))}
              </ul>
            ) : (
              <p className="mb-2 font-bold">Any job title</p>
            )}
            <p className="text-sm text-muted">
              {target.source === "settings" && <>From your target titles in <Link href="/settings" className="underline">Settings</Link>.</>}
              {target.source === "profile" && <>Taken from your <Link href="/profile" className="underline">profile headline</Link>. Set target titles in <Link href="/settings" className="underline">Settings</Link> to override.</>}
              {target.source === "any" && <>Add a headline on your <Link href="/profile" className="underline">profile</Link> or target titles in <Link href="/settings" className="underline">Settings</Link> to narrow this.</>}
            </p>
          </section>

          <section className="card mb-8 p-5">
            <ResultForm action={addFavoriteAction} submitLabel="Follow company" className="grid gap-3 sm:grid-cols-[1fr_2fr]">
              <label><span className="label">Company</span><input name="company" required className="input" placeholder="Anthropic" /></label>
              <label><span className="label">Careers / job board URL</span><input name="careers_url" type="url" required className="input" placeholder="https://job-boards.greenhouse.io/anthropic" /></label>
            </ResultForm>
          </section>

          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-xl font-bold">{favorites.length} / {MAX_FAVORITES} followed</h2>
            <CheckNowButton />
          </div>
          <ul className="flex flex-col gap-3">
            {favorites.map((f) => (
              <li key={f.id} className={`card flex flex-wrap items-center gap-3 p-4 ${f.enabled ? "" : "opacity-60"}`}>
                <span className="tag bg-blue-soft">{f.ats}</span>
                <span className="font-bold">{f.company}</span>
                <span className="font-mono text-xs text-muted">{f.board}</span>
                <span className="ml-auto font-mono text-[11px] text-muted">{f.last_checked_at ? `checked ${new Date(f.last_checked_at).toLocaleString()}` : "not checked yet"}</span>
                {f.last_error && <span className="w-full font-mono text-[11px] text-red">{f.last_error}</span>}
                <form action={toggleFavoriteAction.bind(null, f.id, !f.enabled)}><button className="btn btn-sm">{f.enabled ? "Pause" : "Resume"}</button></form>
                <form action={removeFavoriteAction.bind(null, f.id)}><button className="btn btn-sm btn-danger" aria-label={`Remove ${f.company}`}>✕</button></form>
              </li>
            ))}
          </ul>
        </main>
      </>
    );
  });
}
