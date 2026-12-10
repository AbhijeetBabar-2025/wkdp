"use server";

import { redirect } from "next/navigation";
import { claimLegacy, declineLegacy, legacyClaimAllowed, LegacyClaimError } from "@offerward/core/legacy";
import { scoped } from "@/lib/session";

export async function claimLegacyAction() {
  return scoped(async ({ account }) => {
    if (!legacyClaimAllowed(account.provider)) redirect("/"); // the guest is never offered the claim
    let error: string | null = null;
    try {
      claimLegacy(account);
    } catch (err) {
      console.error("[claim] legacy claim failed:", err instanceof Error ? err.message : err);
      error = err instanceof LegacyClaimError && err.code === "has_data" ? "has_data" : "busy";
    }
    redirect(error ? `/claim?error=${error}` : "/");
  });
}

export async function declineLegacyAction() {
  return scoped(async ({ account }) => {
    if (!legacyClaimAllowed(account.provider)) redirect("/"); // nor may it answer for the owner
    declineLegacy(account);
    redirect("/profile");
  });
}
