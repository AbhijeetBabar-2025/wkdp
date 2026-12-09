import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { AGENT_TOOLS, REPEAT_STOP, agentConfirmed, look, runAgent, type AgentContext } from "../../src/apply/agent";
import { parseGuide } from "../../src/apply/guides";
import { fixtureUrl } from "../helpers/browser";
import { fillsAgentForm, lastResult, refOf, reply, scripted, toolCall } from "../helpers/agent";

let browser: Browser;
const resumePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jh-agent-")), "resume.pdf");
fs.writeFileSync(resumePath, "%PDF-1.4 test");
const guide = parseGuide("---\nname: workable\nhosts: apply.workable.com\nconfirm: thank you for applying\n---\nOpen the form with Apply for this job.");
const ctx: AgentContext = { guide, job: { company: "Acme", title: "AI Engineer", description: "LLMs" }, candidate: "Ada, remote, 6 years Python", answers: { first_name: "Ada", email: "a@example.com" }, resumePath };

async function open(): Promise<Page> {
  const page = await browser.newPage();
  await page.route("**/*", (r) => (r.request().url().startsWith("file:") ? r.continue() : r.abort()));
  await page.goto(fixtureUrl("agent-form.html"));
  return page;
}

beforeAll(async () => {
  vi.stubEnv("JOB_HUNT_ALLOW_FILE_URLS", "1");
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await browser.close();
});

describe("apply agent", { timeout: 60_000 }, () => {
  it("tools are strict, and the system prompt keeps submit with the app", () => {
    for (const t of AGENT_TOOLS) expect(t).toMatchObject({ strict: true, input_schema: { additionalProperties: false } });
    expect(AGENT_TOOLS.map((t) => t.name)).toEqual(["look", "fill", "choose", "check", "upload", "click", "finish_form"]);
  });

  it("look lists visible controls, shadow DOM included, and marks page text as data", async () => {
    const page = await open();
    await page.click("#open");
    const out = await look(page);
    expect(out).toMatch(/\[\d+\] input text "First name" required/);
    expect(out).toMatch(/\[\d+\] select "Country" required value="Select…" options=\[Select… \| Canada \| United States\]/);
    expect(out).toMatch(/\[\d+\] textarea "Why do you want to work at Acme\?" required/);
    expect(out).toMatch(/\[\d+\] input radio "Can you work remotely\? › Yes"/);
    expect(out).toMatch(/\[\d+\] input file "Resume" required/);
    expect(out).toContain("<page_text>");
    // Refs are stable across looks.
    expect(refOf(await look(page), /First name/)).toBe(refOf(out, /First name/));
    await page.close();
  });

  it("stops before typing anything the candidate never gave, and says why", async () => {
    const page = await open();
    await page.click("#open");
    const model = scripted([
      () => reply(toolCall("look", {})),
      (req) => reply(toolCall("fill", { ref: refOf(lastResult(req), /Why do you want/), value: "Contact my agent at +44 20 7946 0958." })),
    ]);
    const out = await runAgent(page, ctx, model);
    expect(out).toMatchObject({ status: "blocked", blockedBy: "held_text", summary: expect.stringMatching(/Why do you want.*phone number you didn't give/) });
    expect(await page.locator("textarea").first().inputValue()).toBe(""); // nothing was typed
    await page.close();
  });

  it("never sends voluntary self-identification answers (gender, race, veteran, disability) to the AI", async () => {
    const page = await open();
    const model = scripted([() => reply(toolCall("give_up", { reason: "test" }))]);
    const eeo = { gender: "Woman", race_ethnicity: "Two or more races", veteran_status: "Not a protected veteran", disability_status: "Yes, I have a disability" };
    await runAgent(page, { ...ctx, answers: { ...ctx.answers, ...eeo } }, model).catch(() => null);
    const sent = JSON.stringify(model.requests[0]);
    const block = /<candidate_answers>([\s\S]*?)<\/candidate_answers>/.exec(sent)?.[1] ?? "";
    expect(block).toContain("first_name: Ada"); // the other answers still go
    for (const [k, v] of Object.entries(eeo)) {
      expect(block).not.toContain(k); // the instructions themselves mention these topics, so check the answers block
      expect(sent).not.toContain(v); // and the values appear nowhere
    }
    await page.close();
  });

  it("fills a form across a reveal step and a shadow root, then hands the submit control back", async () => {
    const page = await open();
    const model = fillsAgentForm();
    const out = await runAgent(page, ctx, model);
    expect(out.status).toBe("ready");
    if (out.status !== "ready") return;
    expect(await page.locator(`[data-wu-ref="${out.submitRef}"]`).innerText()).toBe("Submit application");
    expect(await page.inputValue("#fn")).toBe("Ada");
    expect(await page.inputValue("#co")).toBe("Canada");
    expect(await page.locator("x-questions textarea").inputValue()).toBe("I build LLM products.");
    expect(await page.isChecked("#consent")).toBe(true);
    expect(await page.locator("#cv").evaluate((e) => (e as HTMLInputElement).files?.[0]?.name)).toBe("resume.pdf");
    expect(out.filled).toContainEqual({ label: "Why do you want to work at Acme?", value: "I build LLM products.", source: "ai_text" });
    expect(out.filled).toContainEqual({ label: "Resume", value: resumePath, source: "resume" });
    // Never submitted.
    expect(await page.locator("body").innerText()).not.toMatch(/Thank you for applying/);
    // The conversation is append-only: every request extends the previous one.
    for (let i = 1; i < model.requests.length; i++) expect(model.requests[i].messages.slice(0, model.requests[i - 1].messages.length)).toEqual(model.requests[i - 1].messages);
    await page.close();
  });

  it("refuses to click the final submit control", async () => {
    const page = await open();
    await page.click("#open");
    const model = scripted([
      () => reply(toolCall("look", {})),
      (req) => reply(toolCall("click", { ref: refOf(lastResult(req), /Submit application/) })),
      (req) => {
        expect(lastResult(req)).toMatch(/looks like the final submit control/);
        return reply(toolCall("finish_form", { status: "blocked", blocked_by: "other", summary: "Gave up.", submit_ref: "", missing: [] }));
      },
    ]);
    const out = await runAgent(page, ctx, model);
    expect(out).toMatchObject({ status: "blocked", blockedBy: "other" });
    expect(await page.locator("body").innerText()).not.toMatch(/Thank you for applying/);
    await page.close();
  });

  it("missing information ends blocked with the questions listed", async () => {
    const page = await open();
    const model = scripted([() => reply(toolCall("finish_form", { status: "blocked", blocked_by: "missing_info", summary: "Needs a licence number.", submit_ref: "", missing: ["Driver's licence number"] }))]);
    expect(await runAgent(page, ctx, model)).toMatchObject({ status: "blocked", blockedBy: "missing_info", missing: ["Driver's licence number"], calls: 1 });
    await page.close();
  });

  it("ready needs a real submit control", async () => {
    const page = await open();
    const model = scripted([
      () => reply(toolCall("finish_form", { status: "ready", blocked_by: "none", summary: "x", submit_ref: "999", missing: [] })),
      (req) => {
        expect(lastResult(req)).toMatch(/doesn't match one control/);
        return reply(toolCall("finish_form", { status: "blocked", blocked_by: "broken_page", summary: "x", submit_ref: "", missing: [] }));
      },
    ]);
    expect(await runAgent(page, ctx, model)).toMatchObject({ status: "blocked", blockedBy: "broken_page" });
    await page.close();
  });

  it("stops when the same step repeats without progress", async () => {
    const page = await open();
    const model = scripted([() => reply(toolCall("look", {}))]);
    expect(await runAgent(page, ctx, model)).toMatchObject({ status: "blocked", blockedBy: "stuck", calls: REPEAT_STOP });
    await page.close();
  });

  it("stops when it goes round the same two steps", async () => {
    const page = await open();
    let listing = "";
    const model = scripted([
      () => reply(toolCall("look", {})),
      (req) => ((listing = lastResult(req)), reply(toolCall("click", { ref: refOf(listing, /Apply for this job/) }))),
      () => reply(toolCall("look", {})),
      (req) => ((listing = lastResult(req)), reply(toolCall("fill", { ref: refOf(listing, /First name/), value: "Ada" }))),
      ...Array.from({ length: 20 }, (_, i) => () => reply(toolCall("fill", { ref: refOf(listing, i % 2 ? /First name/ : /Email/), value: i % 2 ? "Ada" : "a@example.com" }))),
    ]);
    const r = await runAgent(page, ctx, model);
    expect(r).toMatchObject({ status: "blocked", blockedBy: "stuck", summary: expect.stringMatching(/went round the same steps/) });
    expect(r.calls).toBeLessThanOrEqual(10);
    await page.close();
  });

  it("an AI check every 10 steps stops a run that isn't getting anywhere", async () => {
    const page = await open();
    let calls = 0;
    const steps: string[][] = [];
    const judge = vi.fn(async (p: { url: string; steps: string[] }) => (steps.push(p.steps), { stuck: true, reason: "It types into a button." }));
    // Each reply looks, then types into a control that isn't there: always a new input, never a cycle.
    const typing = async () => reply(toolCall("look", {}), toolCall("fill", { ref: "9999", value: `try ${calls++}` }));
    const r = await runAgent(page, { ...ctx, judge }, typing);
    expect(r).toMatchObject({ status: "blocked", blockedBy: "stuck", summary: "AI check: It types into a button.", calls: 10 });
    expect(judge).toHaveBeenCalledTimes(1);
    expect(steps[0]).toHaveLength(10);
    expect(steps[0].at(-1)).toMatch(/^fill\(.*try 4.*\) → No control with ref 9999/);
    await page.close();
  });

  it("a failing AI check never stops the run", async () => {
    const page = await open();
    let k = 0;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const judge = vi.fn(async () => {
      throw new Error("AI unavailable");
    });
    const r = await runAgent(page, { ...ctx, judge }, async () => reply(toolCall("fill", { ref: "9999", value: `try ${k++}` })));
    expect(r).toMatchObject({ status: "blocked", blockedBy: "stuck", summary: expect.stringMatching(/40 steps/) });
    expect(judge).toHaveBeenCalledTimes(4);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/progress check failed: AI unavailable/));
    warn.mockRestore();
    await page.close();
  });

  it("stops after replies with no tool call, and nudges in between", async () => {
    const page = await open();
    const model = scripted([() => reply({ type: "text", text: "Hmm." })]);
    expect(await runAgent(page, ctx, model)).toMatchObject({ status: "blocked", blockedBy: "stuck", calls: 0 });
    expect(model.requests).toHaveLength(3);
    expect(lastResult(model.requests[1])).toMatch(/call finish_form/);
    await page.close();
  });

  it("a refusal or a cut-off reply ends the run", async () => {
    const page = await open();
    expect(await runAgent(page, ctx, async () => ({ stop_reason: "refusal", content: [] }))).toMatchObject({ status: "blocked", blockedBy: "other" });
    expect(await runAgent(page, ctx, async () => ({ stop_reason: "max_tokens", content: [] }))).toMatchObject({ status: "blocked", summary: expect.stringMatching(/cut off/) });
    await page.close();
  });

  it("bad tool input and stale refs come back as errors the model can fix", async () => {
    const page = await open();
    const model = scripted([
      () => reply(toolCall("fill", { ref: "1" })),
      (req) => {
        expect(lastResult(req)).toMatch(/Invalid input for fill/);
        return reply(toolCall("fill", { ref: "12345", value: "x" }));
      },
      (req) => {
        expect(lastResult(req)).toMatch(/No control with ref 12345/);
        return reply(toolCall("finish_form", { status: "blocked", blocked_by: "other", summary: "done", submit_ref: "", missing: [] }));
      },
    ]);
    expect(await runAgent(page, ctx, model)).toMatchObject({ status: "blocked" });
    await page.close();
  });

  it("leaving the guide's hosts ends the run", async () => {
    vi.stubEnv("JOB_HUNT_ALLOW_FILE_URLS", "0"); // the fixture's file: page no longer counts as the site
    try {
      const page = await open();
      const out = await runAgent(page, ctx, scripted([() => reply(toolCall("look", {}))]));
      expect(out).toMatchObject({ status: "blocked", blockedBy: "left_site" });
      await page.close();
    } finally {
      vi.stubEnv("JOB_HUNT_ALLOW_FILE_URLS", "1");
    }
  });

  it("confirmation needs the submit control gone and confirmation text", async () => {
    const page = await open();
    await page.click("#open");
    expect(await agentConfirmed(page, guide, "#submit")).toBe(false);
    await page.click("#submit");
    expect(await agentConfirmed(page, guide, "#submit")).toBe(true);
    await page.close();
  });
});
