// Load packages/core/tests/fixtures/dummy-data.json into data/app.db so you can explore the UI.
// Usage: npm run seed                         (single-account mode: the root data/ folder; refuses if the DB already has data,
//                                              or if the folder has accounts.db — then its root app.db is unclaimed legacy data)
//        npm run seed -- --force              (replaces only data/app.db)
//        npm run seed -- --email you@x.com    (seeds that existing account only; --force replaces just its app.db)
import fs from "node:fs";
import path from "node:path";
import { dataRootFor } from "../lib/dataRoot";
import { removeDbFiles, singleAccountSeedRefusal } from "../lib/resetDb";

async function main() {
const dataDir = dataRootFor();
process.env.JOB_HUNT_DATA = dataDir; // before the first core import
const force = process.argv.includes("--force");
const ei = process.argv.indexOf("--email");
const email = ei >= 0 ? process.argv[ei + 1] : null;
if (ei >= 0 && (!email || email.startsWith("--"))) throw new Error("--email needs an address, e.g. --email you@example.com");
if (!email) {
  const refusal = singleAccountSeedRefusal(dataDir);
  if (refusal) throw new Error(refusal);
  process.env.JOB_HUNT_SINGLE_ACCOUNT = "1"; // before the first core import
}

const { withAccount, accountDir, SINGLE_ACCOUNT } = await import("@offerward/core/account");
type Account = import("@offerward/core/account").Account;
let account: Account = SINGLE_ACCOUNT;
if (email) {
  const { findAccountByEmail } = await import("@offerward/core/accounts");
  const found = findAccountByEmail(email);
  if (!found) throw new Error(`No account for ${email}`);
  account = found;
  console.log(`Account mode: ${found.email}`);
} else {
  console.log("Single-account mode: acting on the root data/ folder.");
}
await withAccount(account, async () => {
  const dir = accountDir();
  if (fs.existsSync(path.join(dir, "app.db")) && !force) {
    throw new Error(`${path.join(dir, "app.db")} already exists. Re-run with --force to replace it with dummy data.`);
  }
  if (force) {
    removeDbFiles(dir); // only app.db files: never the folder, so accounts.db, users/* and backups survive
  }

  const { seed, replayEmails } = await import("@offerward/core/testing/seed");
  await seed();
  // Replay the dummy inbox through the real board logic (skip the security-test payload).
  await replayEmails((e) => e.id !== "m-prompt-injection");
  const { all } = await import("@offerward/core/db");
  const rows = all<{ company: string; status: string }>("SELECT company, status FROM applications ORDER BY id");
  console.log(`Seeded dummy profile, 2 resumes and ${rows.length} applications into ${path.join(dir, "app.db")}:`);
  for (const r of rows) console.log(`  ${r.status.padEnd(12)} ${r.company}`);
  console.log(email ? "Start the app (npm run dev) and sign in as that account." : "Start the app (npm run dev) and sign in: the first account is offered this data to claim.");
});
}

main().catch((e) => {
  console.error("seed failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
