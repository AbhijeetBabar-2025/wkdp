# Find the AI automatically

Date: 2026-12-11. Size: a small change.

## Why
People shouldn't need a separately billed API key to use Offerward. They can use either:
- a local model they already run (free; their data stays on the computer), or
- a Claude sign-in (`ant auth login`), which uses the API credits that Max, Ultra and Team plans include.

Offerward should find whichever is there and use it, with nothing to paste.

## Goals
- **Local model.** When no provider is chosen, check for LM Studio (`127.0.0.1:1234`) and Ollama (`127.0.0.1:11434`). If one answers, use it, including its loaded model and, for LM Studio, its loaded context length.
- **Preference order** when the person hasn't chosen:
  1. a Claude key or token in settings;
  2. a Claude sign-in;
  3. a local model;
  4. otherwise Claude, which is "not set up yet", as today.
- **Setup shows what was found** ("Found: LM Studio · qwen2.5-14b-instruct"). It says that `ant auth login` works without a key, and how to use a plan's API credits.

## Non-goals
- Using a claude.ai subscription through Claude Code, or any other app's sign-in. This isn't allowed for other products.
- Offerward as a tool inside Claude Code. That's a possible later project.
- Starting LM Studio or Ollama, or downloading a model.
- Looking anywhere other than this computer (`127.0.0.1`). A server elsewhere on the network still needs `LMSTUDIO_URL`.

## Anti-goals
- **No surprise spending.** The $20 monthly AI limit and the provider choice keep working as they do. An explicit `AI_PROVIDER` or `LMSTUDIO_URL` always wins over detection.
- **No slow screens.** A check takes about 800 ms at most per server, and the result is reused for 60 seconds.
- **Tests never use the network.** `fetch` is stubbed, and every test setup sets `OFFERWARD_LOCAL_AI=off` so a developer's own server never counts. The same switch is there for people who don't want the search.

## Approaches
The person chose A and B together:
- **A. Local model:** detect it.
- **B. Plan credits with a Claude sign-in:** the core already detects the sign-in (`claudeSignedIn`), so B only needs Setup to explain it.
- **C. Offerward inside Claude Code:** left for later. It's a bigger build, only works while Claude Code is in use, and it's unclear whether the terms allow unattended use.

## Design
- **`packages/core/src/localAi.ts`:**
  - `detectLocalAi()` checks LM Studio, then Ollama, and returns `{ kind, url, model, context }` or `null`.
  - For LM Studio, it reads `/api/v0/models` and uses only a **loaded** `llm`/`vlm` model, with its `loaded_context_length`. A model that isn't loaded is never picked, because asking for it makes LM Studio load it on the spot, and it could be huge. This was checked against the real LM Studio on 2026-12-11. It falls back to `/v1/models` for LM Studio versions without the native list.
  - For Ollama, it reads `/v1/models`. Its context is assumed to be 4096 tokens, because Ollama's OpenAI-compatible endpoint uses its own default.
  - Embedding models are skipped.
- **Cache:** `refreshAiChoice()` stores `{ signedIn, local, at }` on `globalThis` and refreshes at most every 60 seconds.
  - `aiReady()` and the start of each engine cycle (`engineTick`) await it.
  - `provider()` stays synchronous and reads the cache.
- **`lmstudio.ts`:**
  - `lmstudioConfigured()` is true when `LMSTUDIO_URL` is set or a local model was detected.
  - The URL, model and context come from settings first, then from detection, then from today's defaults.
- **`llm.ts` `provider()`:**
  1. `AI_PROVIDER` wins;
  2. then `LMSTUDIO_URL`;
  3. then a Claude key, token or sign-in;
  4. then a detected local model;
  5. otherwise Claude.

  `aiLabel()` names the detected server.
- **Desktop Setup** (step 1 "Choose your AI"):
  - a line for what was found, with a "Check again" button;
  - one sentence on `ant auth login` and plan credits.

  The web app's settings page uses the same label.

## Left to the builder
The wording of the Setup line. Which loaded model to pick when several are loaded (the first one is fine).
