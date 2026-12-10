import { scoped } from "@/lib/session";
import Link from "next/link";
import { get } from "@offerward/core/db";
import type { User } from "@/lib/session";

const LINKS = [
  { href: "/", label: "Board" },
  { href: "/postings", label: "Postings" },
  { href: "/history", label: "History" },
  { href: "/favorites", label: "Favorites" },
  { href: "/drafts", label: "Drafts" },
  { href: "/profile", label: "Profile" },
  { href: "/settings", label: "Settings" },
];

export async function Nav({ user, active }: { user: User; active: string }) {
  return scoped(() => {
    const pending = get<{ n: number }>("SELECT COUNT(*) n FROM drafts WHERE status = 'pending'")?.n ?? 0;
    return (
      <header className="border-b-[3px] border-ink bg-cream">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
          <Link href="/" className="mr-auto flex items-center gap-2">
            <span className="grid h-10 w-10 place-items-center border-[3px] border-ink bg-mustard text-xl shadow-hard-sm">🎯</span>
            <span className="text-xl font-bold tracking-tight">
              JOB HUNT <span className="font-mono text-sm font-normal text-muted">HQ</span>
            </span>
          </Link>
          <nav className="flex flex-wrap gap-2" aria-label="Main">
            {LINKS.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                aria-current={active === l.href ? "page" : undefined}
                className={`btn btn-sm ${active === l.href ? "btn-ink" : ""}`}
              >
                {l.label}
                {l.href === "/drafts" && pending > 0 && (
                  <span className="bg-pink px-1.5 text-white">{pending}</span>
                )}
              </Link>
            ))}
          </nav>
          <form action="/api/auth/logout" method="post" className="flex items-center gap-2">
            {user.picture ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={user.picture} alt="" className="h-9 w-9 border-[3px] border-ink object-cover" />
            ) : null}
            <button className="btn btn-sm" title={`Signed in as ${user.name}`}>Log out</button>
          </form>
        </div>
      </header>
    );
  });
}
