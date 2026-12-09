import type { PostingSource } from "../discovery/postings";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { json, write } from "../llm";
import { loadSkill } from "../skills";
import { OUTPUT_RULES } from "../tools";
import { HONESTY_RULES } from "../match/matcher";
import { answersForAi } from "./answers";
import { chooseOption, classifyField } from "./classifyField";
import { checkAiText } from "./outputCheck";
import { isUsOrUnknownLocation } from "./location";
import type { FillPlan, FillValue, FormField, FormSchema } from "./types";

export type FillContext = {
  answers: Record<string, string>;
  resumePath: string;
  job: { company: string; title: string; description: string };
  candidate: string;
  aiFreeText: boolean;
  workDir: string;
  /** The posting's location; US eligibility answers only apply to US / unknown-remote jobs (I1). */
  jobLocation: string;
  /** Where the posting came from; LinkedIn alerts answer "How did you hear" with LinkedIn (M6). */
  source: PostingSource;
};

const NON_US_ELIGIBILITY = "Eligibility for a non-US location — needs you";
const ELIGIBILITY_KEYS = new Set(["work_auth_us", "needs_sponsorship_now", "needs_sponsorship_future"]);

const MAX_WORDS = 150;
const MIN_CONFIDENCE = 0.8;
const CHOICE: FormField["type"][] = ["select", "multiselect", "radio", "checkboxes", "combobox"];

/** Turn a bank value into a field value. Choice fields must land on a real option. */
function valueFor(field: FormField, raw: string): string | null {
  if (!raw) return null;
  if (field.type === "checkbox") return /^(yes|true)$/i.test(raw) ? "Yes" : null;
  if (CHOICE.includes(field.type) && field.options.length) return chooseOption(field.options, raw);
  return raw;
}

function profileValue(key: string, a: Record<string, string>): string {
  if (key === "full_name") return [a.first_name, a.last_name].filter(Boolean).join(" ");
  if (key === "salary_min" && a.salary_min) return a.salary_currency ? `${a.salary_min} ${a.salary_currency}` : a.salary_min;
  return a[key] ?? "";
}

function trimWords(s: string, max: number): string {
  const words = s.trim().split(/\s+/);
  return words.length <= max ? s.trim() : words.slice(0, max).join(" ").replace(/[,;:]?$/, "…");
}

const MapSchema = z.object({ answers: z.array(z.object({ key: z.string(), bank_key: z.string(), option: z.string(), confidence: z.number() })) });

/** One AI call maps the remaining questions to bank entries; answers must come from the bank. */
async function mapQuestions(fields: FormField[], answers: Record<string, string>) {
  if (!fields.length) return new Map<string, { bankKey: string; option: string; confidence: number }>();
  const bank = Object.entries(answersForAi(answers))
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
  const questions = fields.map((f) => ({ key: f.key, question: f.label, options: f.options }));
  const raw = await json(
    MapSchema,
    `${HONESTY_RULES}\n\nMap each job-application question to the candidate's ANSWER BANK. Use ONLY the bank. If the bank doesn't clearly answer a question, return bank_key "" and confidence 0. For questions with options, "option" must be exactly one of the options; otherwise "option" is the answer text.`,
    `ANSWER BANK:\n${bank}\n\nQUESTIONS (JSON):\n${JSON.stringify(questions)}`,
  );
  const parsed = MapSchema.safeParse(raw);
  const out = new Map<string, { bankKey: string; option: string; confidence: number }>();
  if (parsed.success) for (const a of parsed.data.answers) out.set(a.key, { bankKey: a.bank_key, option: a.option, confidence: a.confidence });
  return out;
}

async function freeText(field: FormField, ctx: FillContext): Promise<string> {
  const text = await write(
    `${HONESTY_RULES}\n- Answer in the candidate's voice, first person, at most ${MAX_WORDS} words, plain text, no headings.\n- Use only facts from the resume/profile; connect them to the job description.`,
    `${ctx.candidate}\n\n=== Job: ${ctx.job.title} at ${ctx.job.company} ===\n${ctx.job.description.slice(0, 4000)}\n\nApplication question: ${field.label}`,
    600,
  );
  return trimWords(text, MAX_WORDS);
}

/** The cover letter as a file in workDir, or why it was held back (checkAiText). */
async function coverLetterFile(ctx: FillContext, key: string): Promise<{ file: string } | { held: string }> {
  const text = await write(
    `${HONESTY_RULES}\n\n${OUTPUT_RULES}\nOutput plain text (no Markdown), under 300 words.\n\n---\n\n${loadSkill("cover-letter-generator")}`,
    `${ctx.candidate}\n\n=== Job: ${ctx.job.title} at ${ctx.job.company} ===\n${ctx.job.description.slice(0, 5000)}`,
    1500,
  );
  fs.mkdirSync(ctx.workDir, { recursive: true });
  const file = path.join(ctx.workDir, `cover-letter-${key.replace(/[^\w-]/g, "_")}.txt`);
  const held = checkAiText(text, ctx);
  if (held) return { held };
  fs.writeFileSync(file, text.replace(/[#*_`]/g, ""));
  return { file };
}

export async function planFill(schema: FormSchema, ctx: FillContext): Promise<FillPlan> {
  const plan: FillPlan = { values: [], unknown: [] };
  const add = (f: FormField, value: string | string[], source: FillValue["source"]) => plan.values.push({ key: f.key, label: f.label, value, source });
  const miss = (f: FormField, reason: string) => {
    if (f.required) plan.unknown.push({ key: f.key, label: f.label, reason });
  };
  /** AI-written text goes in only when it repeats nothing the candidate didn't give; otherwise the job needs them. */
  const addAi = (f: FormField, text: string, source: FillValue["source"]) => {
    const held = checkAiText(text, ctx);
    if (held) miss(f, `AI answer held back: ${held}`);
    else add(f, text, source);
  };
  const toMap: FormField[] = [];
  const usJob = isUsOrUnknownLocation(ctx.jobLocation);

  for (const f of schema.fields) {
    if (f.untargetable) {
      miss(f, "Field can't be targeted — needs you");
      continue;
    }
    const k = classifyField(f);
    if (!usJob && (k.kind === "sponsorship" || (k.kind === "profile" && ELIGIBILITY_KEYS.has(k.key)))) {
      miss(f, NON_US_ELIGIBILITY);
      continue;
    }
    switch (k.kind) {
      case "resume":
        add(f, ctx.resumePath, "resume");
        break;
      case "cover_letter":
        if (f.required) {
          if (!ctx.aiFreeText) {
            miss(f, "Cover letter needed (AI free text is off)");
          } else if (f.type === "file") {
            const r = await coverLetterFile(ctx, f.key);
            if ("held" in r) miss(f, `AI cover letter held back: ${r.held}`);
            else add(f, r.file, "cover_letter");
          } else {
            addAi(f, (await freeText({ ...f, label: "Write a short cover letter" }, ctx)).trim(), "cover_letter");
          }
        }
        break;
      case "legal_block":
        miss(f, "Legal agreement — needs you");
        break;
      case "ai_policy":
        miss(f, "Employer AI policy — needs you");
        break;
      case "needs_you":
        miss(f, k.reason);
        break;
      case "consent":
      case "profile":
      case "eeo": {
        const raw =
          k.kind === "eeo" && k.key === "decline"
            ? "Decline to self-identify"
            : k.kind === "profile" && k.key === "how_did_you_hear" && ctx.source === "alert"
              ? "LinkedIn"
              : profileValue(k.key, ctx.answers);
        const v = valueFor(f, raw);
        if (v) add(f, v, k.kind === "profile" ? "profile" : "bank");
        else miss(f, raw ? `No option matches your answer "${raw}"` : `Missing answer: ${k.key}`);
        break;
      }
      case "sponsorship": {
        const label = f.label.toLowerCase();
        const now = ctx.answers.needs_sponsorship_now;
        const future = ctx.answers.needs_sponsorship_future;
        const raw = /future/.test(label) && /\bnow\b|current/.test(label) ? (now === "Yes" || future === "Yes" ? "Yes" : now && future ? "No" : "") : /future/.test(label) ? future : now;
        const v = valueFor(f, raw ?? "");
        if (v) add(f, v, "bank");
        else miss(f, "Missing sponsorship answer");
        break;
      }
      case "free_text":
        if (!f.required) break; // optional free text is never AI-written
        if (ctx.aiFreeText) addAi(f, await freeText(f, ctx), "ai_text");
        else miss(f, "Free-text answer needed (AI free text is off)");
        break;
      case "question":
        toMap.push(f);
        break;
    }
  }

  const mapped = await mapQuestions(toMap, ctx.answers);
  for (const f of toMap) {
    const m = mapped.get(f.key);
    const bankValue = m?.bankKey && Object.hasOwn(ctx.answers, m.bankKey) ? ctx.answers[m.bankKey] : "";
    if (!m || m.confidence < MIN_CONFIDENCE || !bankValue) {
      miss(f, "Not in your answers bank");
      continue;
    }
    if (!usJob && ELIGIBILITY_KEYS.has(m.bankKey)) {
      miss(f, NON_US_ELIGIBILITY);
      continue;
    }
    // AI mapping always uses bankValue, never model-suggested options
    if (f.type === "checkbox") {
      miss(f, "Unrecognized checkbox — needs you");
      continue;
    }
    const v = valueFor(f, bankValue);
    if (v) add(f, v, "ai_map");
    else miss(f, "No option matches your answer");
  }
  return plan;
}
