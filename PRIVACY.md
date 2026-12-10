# Privacy

Offerward runs on your own computer. The Offerward project has no server, no accounts, no analytics, no telemetry and no crash reporting: **nothing about you or how you use Offerward reaches the project or its contributors.**

This page explains what Offerward stores on your computer, what it sends and to whom, and how to delete it. It describes the software; it is not a contract. When you run Offerward, you decide which services it talks to, and you are responsible for your own use of the data it handles (see [Responsible use](docs/RESPONSIBLE_USE.md)).

## What Offerward stores, and where

Everything is stored on your computer only.

| What | Why |
|---|---|
| Your resumes and profile | To match jobs and fill applications |
| Your answers bank (contact details, work eligibility, salary expectations, and the voluntary self-identification answers: gender, race or ethnicity, veteran and disability status) | To fill application forms |
| Job postings, match scores, applications and their status, interview notes | Your board and history |
| Job-related emails from Gmail: sender, subject, a short snippet and how they were classified (not whole mailboxes) | To keep applications up to date |
| Draft replies | Shown to you; sent only when you click Send |
| Each application run: the fields filled, AI-written answers, a screenshot of the form, the result | The History screen, and so you can check what was sent. After 90 days (Preferences → Keep form screenshots and answers for) the screenshots and filled-in values are deleted; the outcome stays, because History and the pacing limits use it |
| AI usage: token counts and estimated cost per call | Settings → AI usage, and the monthly limit |
| A browser profile for the engine's own Chromium | So sites you sign in to (for example Workday) stay signed in |
| Your keys: the AI key, the Google client and Gmail tokens | To use the services you connect |

**Where:**
- **Mac app:** `~/Library/Application Support/Offerward/`. Keys and the Google client are encrypted with the macOS Keychain (Electron `safeStorage`). Gmail tokens are in the app's database in that folder.
- **Web app:** the `data/` folder of your Offerward checkout (one folder per account), and keys in your `.env` file.

## What is sent, and to whom

Offerward only talks to services you set up or point it at:

- **Your AI provider.** Either Anthropic (Claude, with your API key) or a model running on your own computer through LM Studio. To match jobs, write answers, cover letters and reply drafts, classify emails and fill forms, it sends your resume and profile, job descriptions, the text of job-related emails, the text of application pages, and your answers bank, **except your voluntary self-identification answers (gender, race or ethnicity, veteran and disability status), which are never sent to an AI.** With Anthropic, their terms and privacy policy apply to that data; with LM Studio it stays on your computer.
- **Google (Gmail), only if you connect it.** Offerward reads job-related emails and creates draft replies in your Gmail through your own Google OAuth client. It asks for Gmail read and compose access. Emails are sent only when you click Send.
- **Job sites and employers.** When Offerward applies (after you accept the usage notice, and only live after the 7-day dry run), it sends the application to the employer's site: the answers the form asks for, which can include your self-identification answers if you filled them in, and your resume. Public job lists (company job boards and the feeds you turn on) are fetched without any personal data.
- **Sign-in providers (web app only).** If you sign in with LinkedIn or Google, they share your name, verified email and profile picture with your Offerward install.

Offerward never opens linkedin.com or indeed.com pages, never sells or shares data, and has no advertising.

## Deleting your data

- **Mac app:**
  1. Quit Offerward.
  2. Delete `~/Library/Application Support/Offerward/`.
  3. Optionally, open **Keychain Access** and delete **Offerward Safe Storage** (and **WorkedUp Safe Storage**, if you used the app before it was renamed).
- **Web app:** stop the app and delete the `data/` folder and `.env`. To remove one person only, delete their `data/users/<id>/` folder.
- **Gmail:** disconnecting removes Offerward's Gmail tokens from your computer. To revoke its access completely, remove your OAuth client's access at [myaccount.google.com/permissions](https://myaccount.google.com/permissions).
- **Data already sent** to an employer, Google or Anthropic is held by them under their own policies. Contact them to delete it.

## Changes

Changes to this page are recorded in the project's history on GitHub. Security problems: see [SECURITY.md](SECURITY.md).
