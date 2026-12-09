# Auto-Apply Engine — Design (Milestone 1)

**Status:** Draft for review · **Date:** 2026-10-06

## 1. Goal

Job Hunt HQ should find jobs that suit the user and apply to them on the user's behalf, with no intervention in the common case. It must never send something the user wouldn't stand behind.

**Long-term product (not this milestone):** an installable Electron app for paying users. It runs the engine in a built-in browser, keeps all user data local, and uses the user's own AI (a Claude key, LM Studio or Ollama). It is gated by a license from a small accounts and payments backend.

**Milestone order:**
1. **M1 (this spec):** the engine, inside the current Next.js app, tested on the owner's own search for 1–2 weeks.
2. **M2:** Workday support and broader discovery.
3. **M3:** Electron packaging.
4. **M4:** accounts, licensing and payments.

### Success criteria for M1
- New postings from up to 10 favorite companies and from job-alert emails appear within one polling cycle.
- On real Greenhouse, Lever and Ashby forms, at least 80% of postings that pass the gate are completed in dry run with no human input. The rest land in **Needs you** with a stated reason.
- No double submissions, and no submissions in dry-run mode or while paused.
- Every submitted application appears on the board as a green card with the resume used, every answer, and a screenshot of the completed form taken before submit.
- Works with LM Studio (Qwen2.5-14B) and with Claude through `lib/llm.ts`.

## 2. Decisions (agreed 2026-10-06)

| Topic | Decision |
|---|---|
| Where it applies | Companies' own application systems only: **Greenhouse, Lever, Ashby** in M1; Workday in M2. Never LinkedIn Easy Apply or Indeed Apply. |
| Discovery | (a) **Favorites:** up to 10 companies, each with a career page URL, polled on an interval. (b) **Job-alert emails** from LinkedIn, Indeed and Glassdoor already arriving in Gmail. **No scraping of job boards.** |
| Autonomy | Auto-submit with guardrails. Anything uncertain goes to **Needs you**. |
| Browser | A built-in browser behind a `BrowserDriver` interface: Playwright Chromium (persistent profile) in M1, Electron in M3. |
| AI | Bring your own, through `lib/llm.ts` (Claude or LM Studio; Ollama in M3). User data stays local. |
| Form filling | Adapters for each application system, plus an **AI agent fallback** for unknown forms. On a local model the agent fills only and never submits; with Claude it can submit, under the same gate. |
| Resume | The **best fit among the user's own resumes**; no AI rewriting. A cover letter is generated only when the form asks for one. |
| Free-text questions | The **AI writes them** (about 150 words or fewer), with honesty rules. Every answer is logged on the card. Can be turned off in Settings. |
| Limits | 15 per day, 2 per company per 30 days, minimum match 75, postings no older than 30 days. All adjustable. |
| Safety | **Dry-run mode on by default for the first 7 days.** A global Pause switch and a daily digest. |

## 3. Architecture

```
Favorites ──▶ boardWatcher ─┐
                            ├─▶ postings ─▶ prefilter ─▶ matcher ─▶ gate ─▶ applyQueue
Gmail sync ─▶ alertParser ──┘                                                 │
                                                                              ▼
                                   applyEngine ── adapters/{greenhouse,lever,ashby}
                                        │      └─ agentFallback (AI-driven)
                                        ▼
                                   BrowserDriver (Playwright now → Electron later)
                                        │
                                        ▼
                             apply_runs + board (green card / Needs you)
```

### Units (one purpose each)

| Unit | File | Responsibility | Depends on |
|---|---|---|---|
| ATS detection | `lib/ats/detect.ts` | Turn a URL into `{ats, boardToken, jobId?}`, or `unknown`. Follows one redirect and reads embedded iframes or script tags. | fetch |
| Board watcher | `lib/discovery/boards.ts` | List open jobs for a favorite through public job APIs and upsert `postings`. | ats/detect, db |
| Alert parser | `lib/discovery/alerts.ts` | Parse LinkedIn, Indeed and Glassdoor alert emails into postings, and resolve each link to the company's own application URL where possible. | gmail, ats/detect |
| Prefilter | `lib/match/prefilter.ts` | Cheap rule-based drop: titles, keywords, location or remote, seniority, blocklist. | preferences |
| Matcher | `lib/match/matcher.ts` | Use the job-description-analyzer skill to get a JSON result `{score, reasons, gaps, resumeId}`. | llm, skills, resumes |
| Gate | `lib/match/gate.ts` | Pure function: score, caps, age, duplicates, pause and dry-run turned into a decision `apply`, `dry_run` or `skip(reason)`. | db reads only |
| Answers bank | `lib/apply/answers.ts` | Store and look up the user's canonical answers, and map a form question to a bank entry with a confidence. | llm (mapping), db |
| Field filler | `lib/apply/fill.ts` | For each field in the form schema, return a value from the profile, the bank or AI free text, or `unknown`. | answers, llm, profile |
| Adapters | `lib/apply/adapters/*.ts` | Per application system: `readForm(page)` returns a `FormSchema`; `fillForm(page, values)`; `submit(page)`; `confirm(page)` returns a boolean. | BrowserDriver |
| Agent fallback | `lib/apply/agent.ts` | Read an unknown page into a `FormSchema` (via the accessibility tree and the LLM), then fill it. Submits only if the provider allows it and the gate passes. | BrowserDriver, llm |
| Apply engine | `lib/apply/engine.ts` | Orchestrate one posting: open, read, fill, check, screenshot, submit or park, record. Handles idempotency. | everything above |
| BrowserDriver | `lib/browser/driver.ts` | `open(url)`, `page` operations, `screenshot()`, `close()`. One implementation in M1: `playwright.ts`. | playwright |
| Scheduler | `lib/poller.ts` (extended) | Favorites every 6 hours, alerts on each Gmail sync, then drain the apply queue one at a time. | all |

### Public job APIs (to be verified in implementation)
- **Greenhouse:** `https://boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true`. For a single job, `.../jobs/{id}?questions=true` returns its question list.
- **Lever:** `https://api.lever.co/v0/postings/{company}?mode=json`
- **Ashby:** `https://api.ashbyhq.com/posting-api/job-board/{name}`

## 4. Data model (SQLite additions)

```sql
favorites(id, company, careers_url, ats, board_token, enabled, last_checked_at, last_error)
postings(id, source 'favorite'|'alert', source_ref, company, company_key, title, location,
         remote INTEGER, url, apply_url, ats, ats_job_id, description, posted_at,
         state 'new'|'filtered'|'matched'|'queued'|'applied'|'needs_you'|'skipped'|'check_manually',
         state_reason, match_score, match_json, resume_id, created_at, updated_at,
         UNIQUE(apply_url))
answers(key PRIMARY KEY, label, value, kind 'text'|'choice'|'bool'|'number', updated_at)
preferences(key PRIMARY KEY, value)   -- titles, keywords, locations, remote, seniority, blocklist,
                                     -- min_score, daily_cap, per_company_cap, max_age_days,
                                     -- dry_run_until, paused, ai_free_text
apply_runs(id, posting_id, started_at, finished_at, adapter, mode 'dry_run'|'live',
           result 'submitted'|'dry_run_ok'|'needs_you'|'failed'|'check_manually',
           reason, fields_json, ai_answers_json, screenshot_path)
applications: + posting_id, + source 'email'|'manual'|'auto_apply'
```

**Answers bank keys** (seeded at onboarding):
- `full_name`, `email`, `phone`, `city`, `linkedin_url`, `github_url`, `portfolio_url`
- `work_auth_us`, `needs_sponsorship_now`, `needs_sponsorship_future`
- `willing_to_relocate`, `remote_preference`, `salary_min`, `salary_currency`, `start_date`, `notice_period`
- `gender`, `race_ethnicity`, `veteran_status`, `disability_status` (each defaulting to "Decline to self-identify")
- `how_did_you_hear` (default: "Company website")

## 5. Flow

1. **Discover.** The board watcher, and the alert parser on each Gmail sync, upsert postings. De-duplication works by `apply_url`, then by company key + title. A posting that matches an existing application on the board is set to `skipped(already applied)`.
2. **Prefilter.** Rules from the preferences. A failure sets `filtered` with a reason, and no AI is used.
3. **Match.** The LLM returns a structured result. Its prompt starts with the honesty rules, followed by the job-description-analyzer skill; it is trimmed to fit the context via `fitToContext`.
4. **Gate.** Checks score ≥ `min_score`, today's applications (submitted or dry-run-ok) below `daily_cap`, the company's count in the last 30 days below `per_company_cap`, posting age ≤ `max_age_days`, and that auto-apply isn't paused.
   - If it passes, the posting is queued, with mode `dry_run` until `dry_run_until`.
5. **Apply** (one at a time, with a polite pause of about 30–90 s between postings):
   1. Open the `apply_url` with the BrowserDriver.
   2. Pick the adapter by ATS, or the agent for unknown forms.
   3. `readForm` returns a FormSchema: `{label, name, type, required, options[]}`.
   4. `fill.ts` maps each field:
      - **Standard fields** (from the profile and bank): name, email, phone, links and location.
      - **Resume upload:** the file of the chosen resume.
      - **Cover letter:** generated with `cover-letter-generator` only if the form has that field.
      - **Choice and boolean questions:** mapped to the bank by the LLM with a confidence. Below 0.8 means `unknown`.
      - **Free-text questions:** if `ai_free_text` is on, written by the AI in 150 words or fewer from the resume and the job description, and logged in `ai_answers_json`.
      - **Legal or eligibility questions** with no bank answer: `unknown`, **never guessed**.
   5. If any **required** field is `unknown`, the posting goes to `needs_you`, with the list of missing fields and a screenshot.
   6. Fill, then **screenshot** the completed form.
   7. In `dry_run` mode: record `dry_run_ok` and stop.
   8. In `live` mode: submit, then `confirm`. Success records `submitted` and creates a **green card** (`source='auto_apply'`) with an event. Failure **after** the Submit click records `check_manually`, which is never retried.
6. **Digest.** A daily summary on the board shows counts by result, plus the Needs you list.

### Matching later emails to auto-applied cards
When Gmail later sees "Thanks for applying to X", the existing email sync matches by company and role to the auto-applied card. It only adds a timeline event. Status rules are unchanged.

## 6. Guardrails & failure handling

| Situation | Behaviour |
|---|---|
| CAPTCHA, hCaptcha, Turnstile, login wall, bot challenge | Stop and send to `needs_you("verification required")`. **The bot never tries to solve or bypass these.** |
| Form structure changed or the adapter throws | Send to `needs_you` with the error and a screenshot. The adapter's health is shown in Settings. |
| Unknown required legal or eligibility question | Send to `needs_you`. The user can add the answer to the bank with one click, and it is reused afterwards. |
| Network error or timeout before submit | Retry once on the next cycle, then `skipped`. |
| Anything after the Submit click | `check_manually`. **Never resubmitted.** Idempotency comes from `postings.state` plus `apply_runs`. |
| Posting closed (404 or "no longer accepting") | `skipped(closed)` |
| Agent fallback on LM Studio | Fill only, then `needs_you("review AI-filled form")` |
| Paused, or a cap reached | The queue holds; no browser is opened. |

**Honesty rules** (prepended to every apply-time prompt):
- Never invent employers, titles, dates, degrees, metrics, certifications or legal facts.
- Free text must be supported by the resume or profile.
- Salary and eligibility answers come only from the bank.

**User controls:**
- On the Board: a **Pause** switch and the dry-run banner with the days remaining.
- In Settings: preferences, limits, the AI free-text toggle, and the answers bank.
- In Favorites: add or remove up to 10 companies, with the detected application system and the last check time.

## 7. UI additions
- **Favorites page:** paste a careers URL to see the detected application system and how many jobs are open. Shows the 10-company limit.
- **Postings page:** a table of discovered postings, filterable by state. Shows the score and reasons, and Apply now / Skip / Needs you actions.
- **Needs you queue** on the Board, next to "Needs a human":
  - shows the reason and the missing fields;
  - **Open form** opens the pre-filled page in the browser;
  - **Add answer to bank** saves an answer for reuse.
- **Answers bank** section on the Profile page.
- **Application detail:** for auto-applied cards, the resume used, the answers given (AI-written ones marked ✨) and the screenshot.

## 8. Testing
- **Unit tests:**
  - ATS detection from URLs and saved careers pages
  - alert-email parsing, using saved LinkedIn, Indeed and Glassdoor alert emails as fixtures
  - prefilter rules
  - gate decisions (caps, age, pause, dry run), as a pure function
  - answer mapping with the LLM faked
  - honesty-rule placement
- **Adapter tests:** Playwright against **saved copies of real Greenhouse, Lever and Ashby forms**, served locally. Each test asserts that every field was read, filled values land correctly, the resume file is attached, and Submit is not clicked in dry run.
- **Engine tests** (offline, with fakes):
  - idempotency (no double submit)
  - `check_manually` after a post-submit failure
  - CAPTCHA detection leading to Needs you
  - a green card created on success
- **Security:**
  - URLs a user adds are only fetched over http(s), with no private-network targets except LM Studio
  - downloaded HTML is never rendered unescaped
  - screenshots and files stay inside `data/`
- **Live:** a manual dry run against one real public Greenhouse posting with Submit disabled. **Automated tests never submit real applications.**

## 9. Out of scope for M1
- Workday and other systems that need an account (M2)
- Wider discovery across all public application-system boards (M2)
- Electron packaging (M3)
- Accounts, licensing, payments and auto-updates (M4)
- Multi-user
- Scraping job boards
- AI-rewritten resumes

## 10. Risks
- **Form drift:** application systems change their markup. Mitigated by the saved-copy tests, the adapter health panel, and the Needs you fallback.
- **Local model quality:** Qwen 14B is weaker at answer mapping and at the agent fallback. Mitigated by deterministic adapters, a confidence threshold of 0.8, and the agent being fill-only on local models.
- **Employer perception** of automated applications: mitigated by the caps, the polite pacing, best-fit resumes and honest answers.
- **Legal and terms of service:** applications go only to companies' own forms, there's no job-board scraping, and the bot never bypasses CAPTCHAs or bot checks. The user can see every submission.
