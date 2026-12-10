"use server";

import { revalidatePath } from "next/cache";
import { scoped } from "@/lib/session";
import { addFavorite, removeFavorite, setFavoriteEnabled } from "@offerward/core/discovery/favorites";
import { FEED_NAMES } from "@offerward/core/discovery/feeds";
import { applySearchProfile, buildSearchProfile } from "@offerward/core/match/searchProfile";
import { setPref } from "@offerward/core/engine/prefs";
import { checkNow, dismissCheckManually, markAppliedManually, queuePosting, saveAiCap, saveAnswers, savePrefs, skipPosting, validId } from "@offerward/core/engine/actions";
import { acceptTerms, TERMS_VERSION } from "@offerward/core/terms";
import type { ActionResult } from "./actions";

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const refresh = () => revalidatePath("/", "layout");

/** The usage notice: accepted only for the version the page showed. */
export async function acceptTermsAction(version: string) {
  return scoped(async () => {
    if (version !== TERMS_VERSION) return;
    acceptTerms();
    refresh();
  });
}

export async function addFavoriteAction(fd: FormData): Promise<ActionResult> {
  return scoped(async () => {
    try {
      const f = await addFavorite(String(fd.get("company") ?? "").trim().slice(0, 200), String(fd.get("careers_url") ?? ""));
      refresh();
      return { ok: true, message: `Following ${f.company} on ${f.ats} (${f.board})` };
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    }
  });
}

export async function removeFavoriteAction(id: number) {
  return scoped(async () => {
    if (!validId(id)) return;
    removeFavorite(id);
    refresh();
  });
}

export async function toggleFavoriteAction(id: number, enabled: boolean) {
  return scoped(async () => {
    if (!validId(id)) return;
    setFavoriteEnabled(id, enabled);
    refresh();
  });
}

/** Discovers and matches only. Applying happens elsewhere, under the global engine lock. */
export async function checkNowAction(): Promise<ActionResult> {
  return scoped(async () => {
    const r = await checkNow();
    refresh();
    return r;
  });
}

export async function setPausedAction(paused: boolean) {
  return scoped(async () => {
    setPref("paused", paused ? "1" : "0");
    refresh();
  });
}

export async function endDryRunAction() {
  return scoped(async () => {
    setPref("dry_run_until", new Date().toISOString());
    refresh();
  });
}

export async function savePrefsAction(fd: FormData) {
  return scoped(async () => {
    savePrefs(Object.fromEntries(fd));
    refresh();
  });
}

/** The monthly AI limit in US dollars (Settings → AI usage). Blank removes it; anything else must be a sensible amount. */
export async function saveAiCapAction(fd: FormData): Promise<ActionResult> {
  return scoped(async () => {
    const r = saveAiCap(fd.get("ai_monthly_cap_usd"));
    if (r.ok) refresh();
    return r;
  });
}

/** Job sources: which public feeds to read, and whether to crawl company boards found in them. */
export async function saveSourcesAction(fd: FormData) {
  return scoped(async () => {
    setPref("feeds", FEED_NAMES.filter((n) => fd.get(`feed_${n}`)).join(", "));
    setPref("discover_companies", fd.get("discover_companies") ? "1" : "0");
    refresh();
  });
}

/** One AI call: the default resume → target titles, ranking plan, exclusions and (if empty) locations. */
export async function buildSearchProfileAction(): Promise<ActionResult> {
  return scoped(async () => {
    try {
      const r = applySearchProfile(await buildSearchProfile());
      refresh();
      return { ok: true, message: `Target titles: ${r.titles.join(", ")}${r.locations.length ? ` · Locations: ${r.locations.join(", ")}` : ""}` };
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    }
  });
}

export async function saveAnswersAction(fd: FormData): Promise<ActionResult> {
  return scoped(async () => {
    saveAnswers(Object.fromEntries(fd));
    refresh();
    return { ok: true, message: "Answers saved" };
  });
}

// The guards (never re-queue or hide a run that may have submitted, etc.) live in the core's engine/actions,
// shared with the desktop app.
export async function queuePostingAction(id: number, live: boolean) {
  return scoped(async () => {
    if (queuePosting(id, live)) refresh();
  });
}

export async function skipPostingAction(id: number) {
  return scoped(async () => {
    if (skipPosting(id)) refresh();
  });
}

/** User finished a Needs-you application themselves. */
export async function markAppliedManuallyAction(id: number) {
  return scoped(async () => {
    if (markAppliedManually(id)) refresh();
  });
}

/** The user checked the employer's site and the "maybe submitted" application never went through. Runs are kept. */
export async function dismissCheckManuallyAction(id: number) {
  return scoped(async () => {
    if (dismissCheckManually(id)) refresh();
  });
}
