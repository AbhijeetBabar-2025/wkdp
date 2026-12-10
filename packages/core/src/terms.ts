import { getPref, setPref } from "./engine/prefs";

// The usage notice each account accepts before the engine submits anything (live or dry run).
// Change TERMS_VERSION whenever the points change, so everyone is asked again.

export const TERMS_VERSION = "2026-12-09";

export const TERMS = {
  title: "Before Offerward applies for you",
  points: [
    "You are responsible for every application Offerward sends in your name, and for the answers in it.",
    "Some job sites' terms forbid automated applications. Check the terms of the sites you use; Offerward paces itself, but that does not make automation allowed.",
    "The AI can be wrong. The first 7 days are a dry run: forms are filled but not submitted, so you can check its work.",
    "Your data stays on this computer. It goes only to the AI you choose and to the job sites it applies to.",
    "Offerward is open-source software under the Apache License 2.0, provided as is, without warranty of any kind.",
  ],
} as const;

export function termsAccepted(): boolean {
  return getPref("terms_accepted") === TERMS_VERSION;
}

export function acceptTerms(): void {
  setPref("terms_accepted", TERMS_VERSION);
}
