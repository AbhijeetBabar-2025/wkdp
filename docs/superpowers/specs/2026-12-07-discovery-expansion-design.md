# Discovery Expansion — Design (Phase 1 of the AIHawk-inspired roadmap)

**Status:** Approved (plan sign-off 2026-12-07) · **Date:** 2026-12-07

## 1. Why

The engine only finds jobs at ≤10 favorite companies and in LinkedIn alert emails. AIHawk (feder-cr/Jobs_Applier_AI_Agent, MIT) searches many public sources, builds a search profile from the CV and ranks titles with a cheap, explainable scorer before spending AI calls. This phase ports those ideas, not the code. It's TypeScript, it uses our own fetchers and it calls no third-party job database.

Roadmap: **Phase 1 Find more jobs (this spec)** → Phase 2 Apply on more sites (liveness check, AI form-filling guided by per-site Markdown guides: Workday, iCIMS, Workable) → Phase 3 Trust what it did (verification after submit, loop detection, cost tracking).

## 2. Decisions

| Topic | Decision |
|---|---|
| Sources | Our own fetchers over **official public JSON APIs only**: no HTML scraping, and never linkedin.com or indeed.com. This revises M1's "no scraping of job boards" to allow documented public job APIs. |
| New ATS boards | Workable (`apply.workable.com/api/v1/widget/accounts/<slug>?details=true`), SmartRecruiters (`api.smartrecruiters.com/v1/companies/<id>/postings`, with detail fetched per posting when needed), Recruitee (`<slug>.recruitee.com/api/offers/`). Personio (XML) is deferred because it would need an XML parser, which is a new dependency. |
| Feeds | Remotive, Arbeitnow, Himalayas (first page), RemoteOK. **Off by default**: the user turns each one on in Settings. Each fetch runs no more often than every 6 h (Remotive asks for at most 4 calls a day). The source name and the link back are always shown (terms for Remotive and RemoteOK). |
| Company crawl list | A new `companies` table holds every ATS board seen in a feed posting or a resolved alert. With "Discover companies" on, up to 10 due boards are fetched per tick, every 12 h each. Favorites keep their own 10-company limit and aren't duplicated. |
| Auto-apply scope | Unchanged: only Greenhouse, Lever and Ashby are queued. A posting on any other ATS or feed that passes the gate goes to **Needs you** ("Apply on the company site: no auto-apply for X yet"). The Queue button is hidden for these postings, and the server action refuses them. |
| Search profile | A button on Settings ("Build from my resume") makes one `llm.json()` call with a zod schema. It sets target titles (titles plus variants), stores `search_plan` (weights and arcs), merges excluded keywords and fills locations only when they're empty. It never runs automatically. The resume is treated as untrusted text. |
| Title ranker | `match/titleRank.ts`, no AI. Each `search_plan` node has a weight and wordings ("forms"). A form matches as a whole phrase and is worth node weight × form weight × rarity, where rarity is the IDF of its words over the current batch of titles. Each node's best form is log-scaled. Arcs multiply the total (e.g. `when: "devops", multiplier: 0.2`). With no plan, each target title is a node of weight 1. |
| Ranker use | `runMatching` prefilters every new posting (cheap), ranks the ones that pass by title score, and spends AI matching on the top `limit` first. Ranked postings that are left over stay `new`. The breakdown is stored in `match_json.titleRank` and shown as "Why this ranked". |

## 3. Non-goals
- Applying on the new ATSs (that's Phase 2).
- Hugging Face or AIHawk datasets.
- Personio and Workday listing.
- Pruning old postings.

## 4. Data
- `preferences` gets three keys: `search_plan` (JSON, default empty), `feeds` (comma list, default empty), `discover_companies` (`"0"`/`"1"`, default `"0"`).
- New table `companies(id, ats, board, company, origin, enabled, last_checked_at, last_error, created_at, UNIQUE(ats, board))`.
- `postings.source` gains `"feed"` and `"company"`. `ats` is the detected ATS, or the feed's name when the apply link isn't on an ATS.

## 5. Safety
- Every fetch goes through `safeFetch`, and every test uses recorded fixtures with no network.
- There are no new runtime dependencies.
- Every new server action is wrapped in `scoped()`.
