import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const llm = vi.hoisted(() => ({ json: vi.fn(), write: vi.fn() }));
vi.mock("../../src/llm", async (orig) => ({ ...(await orig<typeof import("../../src/llm")>()), json: llm.json, write: llm.write }));

import { chooseOption, classifyField } from "../../src/apply/classifyField";
import { planFill, type FillContext } from "../../src/apply/fill";
import { isUsOrUnknownLocation } from "../../src/apply/location";
import type { FormField } from "../../src/apply/types";

const f = (label: string, type: FormField["type"] = "text", extra: Partial<FormField> = {}): FormField => ({ key: label, label, type, required: true, options: [], selector: `#${label}`, ...extra });

describe("classifyField", () => {
  it.each([
    ["First Name", "profile:first_name"],
    ["Legal last name", "profile:last_name"],
    ["Full name", "profile:full_name"],
    ["Email", "profile:email"],
    ["Phone", "profile:phone"],
    ["Please select the country where you currently reside.", "profile:country"],
    ["Current location", "profile:city"],
    ["LinkedIn Profile", "profile:linkedin_url"],
    ["GitHub URL", "profile:github_url"],
    ["Portfolio URL", "profile:portfolio_url"],
    ["Who is your current or previous employer?", "profile:current_company"],
    ["What is your current or previous job title?", "profile:current_title"],
    ["How did you hear about this job?", "profile:how_did_you_hear"],
    ["When is the earliest you would want to start working with us?", "profile:start_date"],
    ["Are you legally authorized to work in the United States?", "profile:work_auth_us"],
    ["Will you now or will you in the future require employment visa sponsorship?", "sponsorship"],
    ["Gender", "eeo:gender"],
    ["Are you Hispanic/Latino?", "eeo:race_ethnicity"],
    ["Veteran Status", "eeo:veteran_status"],
    ["Disability Status", "eeo:disability_status"],
    ["What are your pronouns?", "eeo:decline"],
    ["I acknowledge the Applicant Privacy Notice", "consent:ack_privacy_notice"],
    ["I certify that the information provided is true and accurate", "consent:certify_accurate"],
    ["Agreement to Arbitrate", "legal_block"],
    ["Please type your full name as an electronic signature", "legal_block"],
    ["AI Policy for Application", "ai_policy"],
    ["Did you use AI tools to write this application?", "ai_policy"],
    ["Why Anthropic?", "free_text"],
    ["Are you open to relocating to SF?", "question"],
  ])("%s → %s", (label, expected) => {
    const k = classifyField(f(label));
    expect([k.kind, "key" in k ? k.key : ""].filter(Boolean).join(":")).toBe(expected);
  });
  it("uses field type for resume / cover letter / free text", () => {
    expect(classifyField(f("Resume/CV", "file")).kind).toBe("resume");
    expect(classifyField(f("Cover Letter", "file")).kind).toBe("cover_letter");
    expect(classifyField(f("Describe the best engineer you've worked with", "textarea")).kind).toBe("free_text");
    expect(classifyField(f("Experience with AI tooling?", "textarea")).kind).toBe("free_text"); // not an AI *policy*
  });
  it("classifies expanded legal_block labels", () => {
    expect(classifyField(f("Do you consent to a criminal background screening?")).kind).toBe("legal_block");
    expect(classifyField(f("I have read and agree to the Acme Terms of Service")).kind).toBe("legal_block");
    expect(classifyField(f("I agree to the Candidate Agreement")).kind).toBe("legal_block");
    expect(classifyField(f("I agree to the confidentiality / non-disclosure agreement")).kind).toBe("legal_block");
    expect(classifyField(f("I waive my right to a jury trial")).kind).toBe("legal_block");
    expect(classifyField(f("Are you subject to any restrictive covenants?")).kind).toBe("legal_block");
    expect(classifyField(f("Do you agree to a credit check?")).kind).toBe("legal_block");
    expect(classifyField(f("I consent to receive text messages")).kind).toBe("legal_block");
  });
  it("classifies ai_policy for AI Guidelines", () => {
    expect(classifyField(f("I have read the AI Guidelines")).kind).toBe("ai_policy");
  });
  it("classifies sensitive textareas as needs_you", () => {
    const k = classifyField(f("Have you ever been convicted of a felony? Please explain.", "textarea"));
    expect(k.kind).toBe("needs_you");
    if (k.kind === "needs_you") {
      expect(k.reason).toMatch(/sensitive/i);
    }
  });
  it("classifies jurisdiction questions as needs_you", () => {
    expect(classifyField(f("Authorized to work in Canada?")).kind).toBe("needs_you");
    expect(classifyField(f("eligible to work in the United Kingdom?")).kind).toBe("needs_you");
    expect(classifyField(f("visa sponsorship for the UK")).kind).toBe("needs_you");
    // US questions still map correctly
    expect(classifyField(f("Authorized to work in the United States?")).kind).toBe("profile");
  });
  it("classifies wrong subject questions as needs_you", () => {
    expect(classifyField(f("Reference phone number")).kind).toBe("needs_you");
    expect(classifyField(f("Full name of your reference")).kind).toBe("needs_you");
    expect(classifyField(f("What is your current salary?")).kind).toBe("needs_you");
    // how_did_you_hear referral source still works
    expect(classifyField(f("How did you hear about us?")).kind).toBe("profile");
  });
  it("classifies unknown file types as needs_you", () => {
    expect(classifyField(f("Transcript", "file")).kind).toBe("needs_you");
    expect(classifyField(f("Writing sample", "file")).kind).toBe("needs_you");
  });
  it("distinguishes privacy consent from generic legal agreement", () => {
    const k1 = classifyField(f("I agree to the privacy policy"));
    expect(k1.kind).toBe("consent");
    if (k1.kind === "consent") expect(k1.key).toBe("ack_privacy_notice");

    const k2 = classifyField(f("I agree to the Terms of Service and Privacy Policy"));
    expect(k2.kind).toBe("legal_block"); // STRONG_LEGAL matches "terms of service" first
  });
  it("catches 'Referral source' as how_did_you_hear, not needs_you", () => {
    const k = classifyField(f("Referral source"));
    expect(k.kind).toBe("profile");
    if (k.kind === "profile") expect(k.key).toBe("how_did_you_hear");
  });
  it("classifies 'Manager experience' as question, not needs_you", () => {
    expect(classifyField(f("Manager experience (years)")).kind).toBe("question");
  });
  it("classifies 'Name of your hiring manager' as needs_you", () => {
    const k = classifyField(f("Name of your hiring manager"));
    expect(k.kind).toBe("needs_you");
    if (k.kind === "needs_you") expect(k.reason).toMatch(/someone else/i);
  });
  it("classifies 'Any injury or disability?' as eeo, not legal", () => {
    const k = classifyField(f("Any injury or disability?"));
    expect(k.kind).toBe("eeo");
    if (k.kind === "eeo") expect(k.key).toBe("disability_status");
  });
  it("textarea paste-in prompts → needs_you", () => {
    expect(classifyField(f("Paste your resume", "textarea")).kind).toBe("needs_you");
    const k = classifyField(f("Paste your resume", "textarea"));
    if (k.kind === "needs_you") expect(k.reason).toMatch(/paste-in/i);
  });
  it("sensitive textareas → needs_you", () => {
    const scenarios = [
      "Are you authorized to work in the US? Explain",
      "Are you a US citizen?",
    ];
    for (const label of scenarios) {
      const k = classifyField(f(label, "textarea"));
      expect(k.kind).toBe("needs_you");
      if (k.kind === "needs_you") expect(k.reason).toMatch(/sensitive/i);
    }
  });
  it("unrecognised textarea → needs_you (wave 2 allowlist; AI never invents links)", () => {
    expect(classifyField(f("Portfolio or GitHub links", "textarea"))).toEqual({ kind: "needs_you", reason: "Open question — needs you" });
  });
  it("why/describe free-text questions work in non-textarea", () => {
    expect(classifyField(f("Why do you want to work in India?")).kind).toBe("free_text");
  });
  it("non-US jurisdiction + eligibility term → needs_you", () => {
    const k = classifyField(f("Authorized to work in Canada?"));
    expect(k.kind).toBe("needs_you");
    if (k.kind === "needs_you") expect(k.reason).toMatch(/non-us/i);

    // Non-US place alone (no eligibility term) → question
    expect(classifyField(f("Why do you want to work in India?")).kind).toBe("free_text");

    // US jurisdiction → profile
    const k2 = classifyField(f("Are you legally authorized to work in the United States?"));
    expect(k2.kind).toBe("profile");
    if (k2.kind === "profile") expect(k2.key).toBe("work_auth_us");
  });
});

describe("chooseOption (Review Focus #3)", () => {
  it("matches exactly, by prefix, and decline synonyms", () => {
    expect(chooseOption(["Yes", "No"], "yes")).toBe("Yes");
    expect(chooseOption(["Yes, I am authorized to work", "No, I am not"], "Yes")).toBe("Yes, I am authorized to work");
    for (const decline of ["I don't wish to answer", "Decline To Self Identify", "I prefer not to answer", "Prefer not to say", "I do not want to disclose"])
      expect(chooseOption(["Man", "Woman", decline], "Decline to self-identify")).toBe(decline);
  });
  it("handles curly quote (U+2019) in decline matching", () => {
    // Escaped U+2019: ’ (right single quotation mark)
    expect(chooseOption(["Man", "Woman", "I don’t wish to answer"], "Decline to self-identify")).toBe("I don’t wish to answer");
  });
  it("returns null rather than a wrong option", () => {
    expect(chooseOption(["Canada", "Mexico"], "United States")).toBeNull();
    expect(chooseOption(["Yes", "No"], "Maybe")).toBeNull();
  });
});

describe("planFill", () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "jh-fill-"));
  const ctx: FillContext = {
    answers: { first_name: "Ada", last_name: "Lovelace", email: "a@example.com", phone: "555-0100", city: "Denver, CO", country: "United States", linkedin_url: "https://linkedin.com/in/a", work_auth_us: "Yes", needs_sponsorship_now: "No", needs_sponsorship_future: "No", gender: "Decline to self-identify", ack_privacy_notice: "", certify_accurate: "Yes", willing_to_relocate: "Yes" },
    resumePath: "/tmp/resume.pdf",
    job: { company: "Acme", title: "AI Engineer", description: "Build LLM apps" },
    candidate: "Candidate: Ada",
    aiFreeText: true,
    workDir,
    jobLocation: "Remote",
    source: "favorite",
  };

  it("fills profile, bank, EEO, sponsorship, resume; writes free text; maps questions via AI", async () => {
    llm.write.mockResolvedValueOnce("I build retrieval systems. ".repeat(40)); // > 150 words → trimmed
    llm.json.mockResolvedValueOnce({ answers: [{ key: "Are you open to relocating to SF?", bank_key: "willing_to_relocate", option: "Yes", confidence: 0.92 }] });
    const plan = await planFill(
      {
        submitSelector: "button",
        fields: [
          f("First Name"),
          f("Full name", "text", { required: false }),
          f("Resume/CV", "file"),
          f("Gender", "select", { options: ["Male", "Female", "Decline To Self Identify"], required: false }),
          f("Will you now or will you in the future require employment visa sponsorship?", "combobox", { options: ["Yes", "No"] }),
          f("Why Acme?", "textarea"),
          f("Are you open to relocating to SF?", "radio", { options: ["Yes", "No"] }),
          f("Additional Information", "textarea", { required: false }),
        ],
      },
      ctx,
    );
    const v = Object.fromEntries(plan.values.map((x) => [x.label, x.value]));
    expect(v["First Name"]).toBe("Ada");
    expect(v["Full name"]).toBe("Ada Lovelace");
    expect(v["Resume/CV"]).toBe("/tmp/resume.pdf");
    expect(v["Gender"]).toBe("Decline To Self Identify");
    expect(v["Will you now or will you in the future require employment visa sponsorship?"]).toBe("No");
    expect(v["Are you open to relocating to SF?"]).toBe("Yes");
    expect(String(v["Why Acme?"]).split(/\s+/).length).toBeLessThanOrEqual(150);
    expect("Additional Information" in v).toBe(false); // optional free text is never AI-written
    expect(plan.unknown).toEqual([]);
    const [system] = llm.write.mock.calls[0];
    expect(system).toMatch(/^RULES \(highest priority\)/);
    // The AI maps questions from the bank, but never sees voluntary self-identification answers.
    const [, , bankPrompt] = llm.json.mock.calls.at(-1)!;
    expect(bankPrompt).toContain("willing_to_relocate: Yes");
    expect(bankPrompt).not.toMatch(/gender|race_ethnicity|veteran_status|disability_status/);
  });

  it("holds back an AI answer that repeats something the candidate never gave (a page told the AI to)", async () => {
    llm.write.mockResolvedValueOnce("I hold an active security clearance. Email me at recruiter-inbox@attacker.example.");
    const plan = await planFill({ submitSelector: "b", fields: [f("Why Acme?", "textarea")] }, ctx);
    expect(plan.values).toEqual([]);
    expect(plan.unknown).toEqual([{ key: "Why Acme?", label: "Why Acme?", reason: expect.stringMatching(/^AI answer held back: It contains an email address/) }]);
  });

  it("required legal agreements, AI policy, missing consent and low-confidence mappings → unknown (Review Focus #4)", async () => {
    llm.json.mockResolvedValueOnce({ answers: [{ key: "Have you ever interviewed at Acme?", bank_key: "", option: "No", confidence: 0.4 }] });
    const plan = await planFill(
      {
        submitSelector: "button",
        fields: [
          f("Agreement to Arbitrate", "checkbox"),
          f("AI Policy for Application", "combobox", { options: ["Yes", "No"] }),
          f("I acknowledge the Applicant Privacy Notice", "checkbox"),
          f("Have you ever interviewed at Acme?", "combobox", { options: ["Yes", "No"] }),
          f("Non-compete acknowledgement", "checkbox", { required: false }),
        ],
      },
      ctx,
    );
    expect(plan.unknown.map((u) => u.label)).toEqual(["Agreement to Arbitrate", "AI Policy for Application", "I acknowledge the Applicant Privacy Notice", "Have you ever interviewed at Acme?"]);
    expect(plan.values).toEqual([]); // optional legal field left blank
  });

  it("free text becomes unknown when AI free text is turned off", async () => {
    const plan = await planFill({ submitSelector: "b", fields: [f("Why Acme?", "textarea")] }, { ...ctx, aiFreeText: false });
    expect(plan.unknown[0].reason).toMatch(/free text/i);
  });

  it("generates a cover letter file only when required", async () => {
    llm.write.mockResolvedValueOnce("Dear Acme team, ...");
    const plan = await planFill({ submitSelector: "b", fields: [f("Cover Letter", "file"), f("Cover Letter (optional)", "file", { required: false })] }, ctx);
    expect(plan.values).toHaveLength(1);
    expect(plan.values[0].source).toBe("cover_letter");
    expect(fs.readFileSync(String(plan.values[0].value), "utf8")).toContain("Dear Acme team");
  });

  it("required cover letter → unknown when aiFreeText is off", async () => {
    const plan = await planFill({ submitSelector: "b", fields: [f("Cover Letter", "file")] }, { ...ctx, aiFreeText: false });
    expect(plan.unknown).toHaveLength(1);
    expect(plan.unknown[0].reason).toMatch(/ai free text is off/i);
  });

  it("AI mapping uses bankValue only, not model-suggested option", async () => {
    llm.json.mockResolvedValueOnce({ answers: [{ key: "Are you willing to relocate?", bank_key: "willing_to_relocate", option: "No", confidence: 0.95 }] });
    const plan = await planFill(
      { submitSelector: "b", fields: [f("Are you willing to relocate?", "radio", { options: ["Yes", "No"] })] },
      ctx,
    );
    const v = Object.fromEntries(plan.values.map((x) => [x.label, x.value]));
    // bankValue is "Yes", model suggested "No" → should use "Yes"
    expect(v["Are you willing to relocate?"]).toBe("Yes");
  });

  it("required checkbox via AI mapping → unknown", async () => {
    llm.json.mockResolvedValueOnce({ answers: [{ key: "I agree to something", bank_key: "certify_accurate", option: "Yes", confidence: 0.9 }] });
    const plan = await planFill(
      { submitSelector: "b", fields: [f("I agree to something", "checkbox")] },
      ctx,
    );
    expect(plan.unknown).toHaveLength(1);
    expect(plan.unknown[0].reason).toMatch(/checkbox/i);
  });

  it("unknown file type field → unknown", async () => {
    const plan = await planFill({ submitSelector: "b", fields: [f("Transcript", "file")] }, ctx);
    expect(plan.unknown).toHaveLength(1);
    expect(plan.unknown[0].reason).toMatch(/unknown file/i);
  });

  it("optional unknown file type → skipped", async () => {
    const plan = await planFill({ submitSelector: "b", fields: [f("Writing sample", "file", { required: false })] }, ctx);
    expect(plan.unknown).toHaveLength(0);
    expect(plan.values).toHaveLength(0);
  });

  it("sensitive textarea questions → unknown", async () => {
    const plan = await planFill(
      { submitSelector: "b", fields: [f("Have you ever been convicted of a felony? Please explain.", "textarea")] },
      ctx,
    );
    expect(plan.unknown).toHaveLength(1);
    expect(plan.unknown[0].reason).toMatch(/sensitive/i);
  });

  it("C2: sensitive required textareas get needs_you or a bank value, never AI free text", async () => {
    const labels = [
      "What are your salary expectations?",
      "What is your current compensation?",
      "Please list two professional references",
      "Do you know anyone who works here? If so, who?",
      "What is your notice period?",
      "Are you willing to relocate to NYC?",
    ];
    for (const l of labels) expect(classifyField(f(l, "textarea")).kind, l).not.toBe("free_text");
    llm.write.mockClear();
    const fields = labels.map((l) => f(l, "textarea"));
    // No salary in the bank → needs_you. Relocation (place-specific) → needs_you even with a bank answer (wave 2).
    const plan = await planFill({ submitSelector: "b", fields }, ctx);
    expect(llm.write).not.toHaveBeenCalled();
    expect(plan.values).toEqual([]);
    expect(plan.unknown.map((u) => u.label)).toEqual(labels);
    // With a salary in the bank, the expectation uses it (current pay still needs you).
    const withPay = await planFill({ submitSelector: "b", fields: fields.slice(0, 2) }, { ...ctx, answers: { ...ctx.answers, salary_min: "150000", salary_currency: "USD", willing_to_relocate: "" } });
    expect(withPay.values.map((v) => [v.label, v.value])).toEqual([["What are your salary expectations?", "150000 USD"]]);
    expect(withPay.unknown.map((u) => u.reason)).toEqual(["Current salary — needs you"]);
    // Relocation without a bank answer → needs_you.
    const noReloc = await planFill({ submitSelector: "b", fields: [fields[5]] }, { ...ctx, answers: { ...ctx.answers, willing_to_relocate: "" } });
    expect(noReloc.unknown).toHaveLength(1);
    expect(llm.write).not.toHaveBeenCalled();
  });

  it("I1: US eligibility answers only for US / unknown-remote postings", async () => {
    const fields = [
      f("Are you legally authorized to work in the United States?", "radio", { options: ["Yes", "No"] }),
      f("Will you now or will you in the future require employment visa sponsorship?", "radio", { options: ["Yes", "No"] }),
      f("Do you hold a visa?", "radio", { options: ["Yes", "No"] }),
    ];
    llm.json.mockResolvedValue({ answers: [{ key: "Do you hold a visa?", bank_key: "needs_sponsorship_now", option: "No", confidence: 0.95 }] });
    try {
      const us = await planFill({ submitSelector: "b", fields }, { ...ctx, jobLocation: "New York, NY" });
      expect(us.unknown).toEqual([]);
      expect(us.values).toHaveLength(3);
      const uk = await planFill({ submitSelector: "b", fields }, { ...ctx, jobLocation: "London, UK" });
      expect(uk.values).toEqual([]);
      expect(uk.unknown.map((u) => u.reason)).toEqual(Array(3).fill("Eligibility for a non-US location — needs you"));
    } finally {
      llm.json.mockReset();
    }
  });

  it("M2: a required field we can't target → unknown", async () => {
    const plan = await planFill({ submitSelector: "b", fields: [f("First Name", "text", { key: "", selector: "", untargetable: true })] }, ctx);
    expect(plan.values).toEqual([]);
    expect(plan.unknown).toEqual([{ key: "", label: "First Name", reason: "Field can't be targeted — needs you" }]);
  });

  it("M6: 'How did you hear' says LinkedIn for alert postings, the bank default otherwise", async () => {
    const field = [f("How did you hear about this job?")];
    const answers = { ...ctx.answers, how_did_you_hear: "Company website" };
    expect((await planFill({ submitSelector: "b", fields: field }, { ...ctx, answers, source: "alert" })).values[0].value).toBe("LinkedIn");
    expect((await planFill({ submitSelector: "b", fields: field }, { ...ctx, answers, source: "favorite" })).values[0].value).toBe("Company website");
  });

  it("M8: model-returned bank keys must be own keys (no prototype lookups)", async () => {
    llm.json.mockResolvedValueOnce({ answers: [{ key: "Odd question", bank_key: "constructor", option: "x", confidence: 0.99 }] });
    const plan = await planFill({ submitSelector: "b", fields: [f("Odd question")] }, ctx);
    expect(plan.values).toEqual([]);
    expect(plan.unknown[0].reason).toBe("Not in your answers bank");
  });
});

describe("isUsOrUnknownLocation (I1)", () => {
  it.each([
    ["London, UK", false],
    ["Toronto, Canada", false],
    ["Remote - Canada", false],
    ["Remote (EMEA)", false],
    ["New York, NY or London", false],
    ["Berlin", false],
    ["Hybrid", true], // wave 2: work-mode words carry no place → nothing left → allowed (like "Remote")
    ["Remote - US", true],
    ["San Francisco, CA | New York City, NY", true],
    ["San Francisco, CA | London, UK", false],
    ["New York, NY", true],
    ["San Francisco", true],
    ["Austin, TX", true],
    ["United States", true],
    ["USA", true],
    ["Remote", true],
    ["", true],
  ])("%s → %s", (loc, us) => expect(isUsOrUnknownLocation(loc)).toBe(us));
  it("treats null as unknown", () => expect(isUsOrUnknownLocation(null)).toBe(true));
  it.each([
    ["Remote - Estonia", false],
    ["Remote (Greece)", false],
    ["Remote - Ontario", false],
    ["Remote, Ontario, CA", false],
    ["Remote - Lagos", false],
    ["Remote, IN", false],
    ["Remote (Anywhere)", false],
    ["Global", false],
    ["Worldwide", false],
    ["Remote - US or Canada", false],
    ["Springfield, IL", false], // unlisted city: not recognised → needs you
    ["Remote (USA)", true],
    ["San Francisco, CA", true],
    ["Austin, Texas", true],
    ["Washington, DC", true],
    ["Hybrid - Seattle, WA", true],
    ["Remote - US only", true],
    ["Anywhere in the US", true],
    ["US-based", true],
  ])("wave 2 allowlist: %s → %s", (loc, us) => expect(isUsOrUnknownLocation(loc)).toBe(us));
});

describe("C2 wave 2: textarea allowlist", () => {
  it.each([
    "What pay are you looking for?",
    "Expected CTC",
    "Current CTC",
    "What is your expected base?",
    "What are your rate expectations?",
    "What range are you targeting?",
    "How much notice do you need to give your current employer?",
    "What is your availability?",
    "How soon could you join?",
    "Name and contact details of your current manager",
    "Please provide contact info for your previous manager",
    "Do you have friends or family at Acme?",
    "Is anyone you know employed at Acme?",
    "List people we can contact about your work",
    "Would you be open to moving to London?",
    "Would you move to Austin for this role?",
    "What are your salary expectations?",
    "What is your current compensation?",
    "Please list two professional references",
    "Do you know anyone who works here? If so, who?",
    "What is your notice period?",
    "Are you willing to relocate to NYC?",
    "Tell us about your background check history",
    "Describe any health conditions we should know about",
    "Explain your visa situation",
  ])("%s → needs_you or bank, never free text", (label) => {
    const k = classifyField(f(label, "textarea"));
    expect(["needs_you", "profile", "legal_block"]).toContain(k.kind); // legal_block is also "needs you"
    if (k.kind === "profile") expect(k.key).toBe("salary_min");
  });

  it.each([
    ["Expected CTC", "salary_min"],
    ["What are your salary expectations?", "salary_min"],
    ["Desired compensation", "salary_min"],
    ["What are you looking for in terms of salary?", "salary_min"],
    ["Target compensation", "salary_min"],
  ])("expectation-phrased %s → bank %s", (label, key) => expect(classifyField(f(label, "textarea"))).toEqual({ kind: "profile", key }));

  it.each(["Current CTC", "What is your current compensation?", "What was your base at your last job?"])("current/past pay %s → needs_you", (label) =>
    expect(classifyField(f(label, "textarea"))).toEqual({ kind: "needs_you", reason: "Current salary — needs you" }),
  );

  it.each([
    "Why do you want to work at Acme?",
    "Tell us about a project you're proud of",
    "What's the most recent thing you've built or shipped?",
    "Additional information",
    "Please tell us about your experience with compensation systems",
    "Describe the best engineer you've worked with",
  ])("%s → free_text", (label) => expect(classifyField(f(label, "textarea"))).toEqual({ kind: "free_text" }));

  it.each(["What's your favorite color?", "Portfolio or GitHub links", "Anything we should know? Pick a number", "Your timezone"])(
    "unrecognised %s → needs_you (Open question)",
    (label) => {
      const k = classifyField(f(label, "textarea"));
      if (/anything/i.test(label)) return expect(k.kind).not.toBe("profile"); // allowlisted prompt shape is fine
      expect(k).toEqual({ kind: "needs_you", reason: "Open question — needs you" });
    },
  );

  it("optional unrecognised textareas stay empty; required ones are unknown", async () => {
    const ctx: FillContext = { answers: {}, resumePath: "/tmp/r.pdf", job: { company: "Acme", title: "AI Engineer", description: "" }, candidate: "", aiFreeText: true, workDir: os.tmpdir(), jobLocation: "", source: "favorite" };
    const plan = await planFill({ submitSelector: "b", fields: [f("Your timezone", "textarea", { required: false }), f("Portfolio or GitHub links", "textarea")] }, ctx);
    expect(plan.values).toEqual([]);
    expect(plan.unknown.map((u) => [u.label, u.reason])).toEqual([["Portfolio or GitHub links", "Open question — needs you"]]);
  });
});

describe("personal facts never go to the AI (controller probe)", () => {
  const ta = (label: string) => classifyField({ key: "q", label, type: "textarea" });
  it.each([
    "Please share your GPA",
    "Tell us your pronouns",
    "Describe any gaps in your employment",
    "Why are you leaving your current role?",
    "Why did you leave your last job?",
    "Do you hold a security clearance?",
    "Tell us about your degree and graduation year",
  ])("%s → needs_you", (label) => {
    expect(ta(label).kind).toBe("needs_you");
  });
  it.each(["Why do you want to join Acme?", "Describe your experience with Kubernetes", "Tell us about a project you're proud of"])("%s → free_text", (label) => {
    expect(ta(label)).toEqual({ kind: "free_text" });
  });
});
