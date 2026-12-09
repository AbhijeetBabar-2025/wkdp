import type { Page } from "playwright";
import { safeFetch, type Fetcher } from "../net";
import { FillError, fillField, readFields } from "./dom";
import type { FillValue, FormField, FormSchema } from "./types";

export interface Adapter {
  name: "greenhouse" | "lever" | "ashby" | "generic";
  readForm(page: Page, posting: { board: string | null; ats_job_id: string | null }, fetcher?: Fetcher): Promise<FormSchema>;
  confirmed(page: Page): Promise<boolean>;
}

const bodyText = async (page: Page) => (await page.locator("body").innerText().catch(() => "")).slice(0, 5000);

/** First selector (in list order) with a match, or null; `readFields` alone would pick first in document order. */
async function pickScope(page: Page, selectors: string[]): Promise<string | null> {
  for (const s of selectors) if ((await page.locator(s).count()) > 0) return s;
  return null;
}

/** ATS adapters read ONLY their own form container. No container → no fields → "No application form found" (needs you). */
async function scopedFields(page: Page, selector: string): Promise<FormField[]> {
  const scope = await pickScope(page, [selector]);
  return scope ? readFields(page, scope) : [];
}

/** Text-based confirmations only count once the submit control has disappeared. */
async function submitGone(page: Page, selector: string): Promise<boolean> {
  return (await page.locator(selector).filter({ visible: true }).count()) === 0;
}

/** Greenhouse's job API lists options for its react-select dropdowns (not readable from the DOM until opened). */
async function greenhouseOptions(board: string, jobId: string, fetcher: Fetcher): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  try {
    const res = await fetcher(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs/${encodeURIComponent(jobId)}?questions=true`);
    if (!res.ok) return out;
    const walk = (node: unknown) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== "object") return;
      const o = node as { name?: unknown; values?: unknown };
      if (typeof o.name === "string" && Array.isArray(o.values) && o.values.length) {
        out.set(o.name.replace(/\[\]$/, ""), o.values.map((v) => String((v as { label?: unknown }).label ?? "")).filter(Boolean));
      }
      Object.values(node).forEach(walk);
    };
    walk(await res.json());
  } catch {
    // options are an enhancement; the DOM schema still works without them
  }
  return out;
}

const GH_SUBMIT = '#application-form button[type="submit"]';

const greenhouse: Adapter = {
  name: "greenhouse",
  async readForm(page, posting, fetcher = safeFetch) {
    const fields = await scopedFields(page, "#application-form");
    // Greenhouse's upload widgets are labelled "Attach"; their stable ids say what they are.
    for (const f of fields) {
      if (f.type !== "file") continue;
      if (f.key === "resume") Object.assign(f, { label: "Resume/CV", required: true });
      else if (f.key === "cover_letter") f.label = "Cover Letter";
    }
    if (posting.board && posting.ats_job_id) {
      const opts = await greenhouseOptions(posting.board, posting.ats_job_id, fetcher);
      for (const f of fields) if (!f.options.length && opts.has(f.key)) f.options = opts.get(f.key)!;
    }
    return { fields, submitSelector: GH_SUBMIT };
  },
  async confirmed(page) {
    try {
      if (/\/confirmation\b/.test(new URL(page.url()).pathname)) return true;
    } catch {
      // invalid URL: fall through to the text check
    }
    return (await submitGone(page, GH_SUBMIT)) && /thank you for applying|application (has been )?(received|submitted)/i.test(await bodyText(page));
  },
};

const GENERIC_SUBMIT = 'button:has-text("Submit"), input[type="submit"], button:has-text("Apply")';

const generic: Adapter = {
  name: "generic",
  async readForm(page) {
    const fields = await readFields(page, (await pickScope(page, ["form", "main"])) ?? "body");
    return { fields, submitSelector: GENERIC_SUBMIT };
  },
  async confirmed(page) {
    return (await submitGone(page, GENERIC_SUBMIT)) && /thank you for (applying|your application)|application (was |has been )?(received|submitted)|we('ve| have) received your application/i.test(await bodyText(page));
  },
};

const lever: Adapter = {
  name: "lever",
  async readForm(page) {
    return { fields: await scopedFields(page, "#application-form"), submitSelector: "#btn-submit" };
  },
  async confirmed(page) {
    try {
      if (/\/thanks\/?$/.test(new URL(page.url()).pathname)) return true;
    } catch {
      // invalid URL: fall through to the text check
    }
    return (await submitGone(page, "#btn-submit")) && /application submitted|thanks for applying/i.test(await bodyText(page));
  },
};

const ASHBY_SUBMIT = ".ashby-application-form-submit-button";

const ashby: Adapter = {
  name: "ashby",
  async readForm(page) {
    return { fields: await scopedFields(page, ".ashby-application-form-container"), submitSelector: ASHBY_SUBMIT };
  },
  async confirmed(page) {
    return (await submitGone(page, ASHBY_SUBMIT)) && /thanks for applying|application was successfully submitted|application (has been )?(received|submitted)/i.test(await bodyText(page));
  },
};

const ADAPTERS: Record<string, Adapter> = { greenhouse, lever, ashby, generic };

export function pickAdapter(ats: string): Adapter {
  return Object.hasOwn(ADAPTERS, ats) ? ADAPTERS[ats] : generic;
}

/** FillError (from here or fillField) intentionally propagates; Task 12 maps it to needs_you. */
export async function fillAll(page: Page, schema: FormSchema, values: FillValue[]) {
  const filled = new Set<FormField>();
  for (const v of values) {
    let field = schema.fields.find((f) => f.key === v.key && f.label === v.label);
    if (!field) {
      const byLabel = schema.fields.filter((f) => f.label === v.label);
      if (byLabel.length > 1) throw new FillError(`Ambiguous form field "${v.label}"`);
      field = byLabel[0];
    }
    if (!field) throw new FillError(`No form field for "${v.label}"`);
    await fillField(page, field, v.value);
    filled.add(field);
  }
  for (const f of schema.fields) {
    if (f.required && !filled.has(f)) throw new FillError(`Required field not filled: "${f.label}"`);
  }
}

export async function submit(page: Page, schema: FormSchema) {
  await page.locator(schema.submitSelector).first().click();
}
