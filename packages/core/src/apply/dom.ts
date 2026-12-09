import type { Page } from "playwright";
import type { FieldType, FormField } from "./types";

/** Read every fillable field inside `scope` (falls back to <body>). Runs in the page. */
export async function readFields(page: Page, scope: string): Promise<FormField[]> {
  const raw = await page.evaluate((scopeSel) => {
    const root = document.querySelector(scopeSel) ?? document.body;
    const txt = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
    const ownLabel = (el: HTMLInputElement) => {
      const byLabel = el.labels && el.labels.length ? el.labels[0].innerText : "";
      const ids = el.getAttribute("aria-labelledby");
      const byAria = ids ? ids.split(/\s+/).map((id) => document.getElementById(id)?.innerText ?? "").join(" ") : "";
      return txt(byLabel || byAria || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "");
    };
    const visible = (el: Element) => {
      const r = (el as HTMLElement).getBoundingClientRect();
      const st = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
    };
    const groupLabel = (inputs: HTMLInputElement[], optionTexts: string[]) => {
      const legend = inputs[0].closest("fieldset")?.querySelector("legend")?.innerText;
      if (legend) return txt(legend);
      const grp = inputs[0].closest("[role=radiogroup],[role=group]");
      if (grp?.getAttribute("aria-label")) return txt(grp.getAttribute("aria-label"));
      let node: HTMLElement | null = inputs[0].parentElement;
      while (node && !inputs.every((i) => node!.contains(i))) node = node.parentElement;
      for (let n: HTMLElement | null = node; n && n !== root.parentElement; n = n.parentElement) {
        const cand = Array.from(n.querySelectorAll("label, legend, p, span, div"))
          .map((e) => txt((e as HTMLElement).innerText))
          .find((t) => t && !optionTexts.includes(t) && t.length < 300 && !optionTexts.some((o) => t === o));
        if (cand) return cand;
      }
      return "";
    };
    const out: { key: string; label: string; type: string; required: boolean; options: string[]; selector: string; untargetable?: boolean }[] = [];
    const seen = new Set<string>();
    for (const el of Array.from(root.querySelectorAll("input, textarea, select"))) {
      const e = el as HTMLInputElement;
      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute("role");
      const type = tag === "textarea" ? "textarea" : tag === "select" ? (e.multiple ? "multiselect" : "select") : role === "combobox" ? "combobox" : (e.type || "text").toLowerCase();
      if (["hidden", "submit", "button", "search", "image", "reset", "password"].includes(type)) continue;
      const isChoice = type === "radio" || type === "checkbox";
      if (!isChoice && type !== "file" && !visible(el)) continue;
      // Validation proxies (e.g. react-select's invisible "required" input beside a combobox) aren't fields.
      if (!isChoice && type !== "file" && (el.getAttribute("aria-hidden") === "true" || (e.tabIndex < 0 && getComputedStyle(el).opacity === "0"))) continue;
      const required = e.required || el.getAttribute("aria-required") === "true";
      if (isChoice && e.name) {
        if (seen.has(e.name)) continue;
        seen.add(e.name);
        const group = Array.from(root.querySelectorAll(`input[name="${CSS.escape(e.name)}"]`)) as HTMLInputElement[];
        const options = group.map((g) => txt(g.labels?.[0]?.innerText || g.getAttribute("aria-label") || g.value));
        if (group.length === 1 && type === "checkbox") {
          out.push({ key: e.name, label: ownLabel(e), type: "checkbox", required, options: [], selector: `input[name="${CSS.escape(e.name)}"]` });
        } else {
          const label = groupLabel(group, options);
          out.push({ key: e.name, label, type: type === "radio" ? "radio" : "checkboxes", required: required || group.some((g) => g.required) || /[*✱]\s*$/.test(label), options, selector: `input[name="${CSS.escape(e.name)}"]` });
        }
        continue;
      }
      const selector = e.id ? `#${CSS.escape(e.id)}` : e.name ? `${tag}[name="${CSS.escape(e.name)}"]` : "";
      const label = ownLabel(e);
      if (!selector) {
        // No id/name: we can't address it. A required one must surface (→ needs you), never vanish (M2).
        if (required || /[*✱]\s*$/.test(label)) out.push({ key: "", label, type: isChoice ? "checkbox" : type, required: true, options: [], selector: "", untargetable: true });
        continue;
      }
      const options = tag === "select" ? Array.from((el as unknown as HTMLSelectElement).options).map((o) => txt(o.text)).filter((t) => t && !/^(select|--|choose)/i.test(t)) : [];
      out.push({ key: e.name || e.id, label, type: isChoice ? "checkbox" : type, required: required || /[*✱]\s*$/.test(label), options, selector });
    }
    return out;
  }, scope);
  return raw.map((f) => ({ ...f, type: f.type as FieldType, label: f.label.replace(/\s*[*✱]\s*$/, "").replace(/\s*[*✱]\s*/g, " ").trim() }));
}

export class FillError extends Error {}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

export async function fillField(page: Page, f: FormField, value: string | string[]): Promise<void> {
  const loc = page.locator(f.selector).first();
  const values = Array.isArray(value) ? value : [value];
  switch (f.type) {
    case "file":
      await page.setInputFiles(f.selector, values[0]);
      return;
    case "select":
      await loc.selectOption({ label: values[0] });
      return;
    case "multiselect":
      await loc.selectOption(values.map((label) => ({ label })));
      return;
    case "checkbox":
      if (/^(yes|true|1)$/i.test(values[0])) await loc.check({ force: true });
      return;
    case "radio":
    case "checkboxes": {
      const wanted = new Set(values.map(norm));
      const inputs = page.locator(f.selector);
      const n = await inputs.count();
      let checked = 0;
      for (let i = 0; i < n; i++) {
        const input = inputs.nth(i);
        const label = await input.evaluate((el) => {
          const e = el as HTMLInputElement;
          return (e.labels?.[0]?.innerText || e.getAttribute("aria-label") || e.value || "").replace(/\s+/g, " ").trim();
        });
        if (wanted.has(norm(label))) {
          await input.check({ force: true });
          checked++;
        }
      }
      if (checked === 0) throw new FillError(`No option matching "${values.join(", ")}" for "${f.label}"`);
      return;
    }
    case "combobox":
      await loc.click();
      await loc.fill(values[0]);
      await page.locator('[role="option"]').first().waitFor({ state: "visible", timeout: 1500 }).catch(() => null);
      {
        const options = page.locator('[role="option"]:visible');
        const count = await options.count();
        if (count === 0) {
          await loc.press("Enter"); // react-select-style widgets without a visible listbox
          return;
        }
        const want = norm(values[0]);
        for (let i = 0; i < count; i++) {
          const text = norm((await options.nth(i).innerText()) ?? "");
          if (text === want || text.startsWith(want)) {
            await options.nth(i).click();
            return;
          }
        }
        throw new FillError(`No option matching "${values[0]}" for "${f.label}"`);
      }
    default:
      await loc.fill(values[0]);
  }
}

/** A visible CAPTCHA / bot challenge. We never try to solve or bypass these. */
export async function hasVisibleChallenge(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const big = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 100 && r.height > 100 && getComputedStyle(el).visibility !== "hidden";
    };
    const frames = Array.from(document.querySelectorAll('iframe[src*="recaptcha/api2/bframe"], iframe[src*="recaptcha/enterprise/bframe"], iframe[src*="hcaptcha.com"], iframe[src*="challenges.cloudflare.com"]'));
    if (frames.some(big)) return true;
    return /verify (that )?you are (a )?human|complete the (captcha|security check)|are you a robot/i.test(document.body?.innerText ?? "");
  });
}

export async function looksClosed(page: Page): Promise<boolean> {
  const text = (await page.locator("body").innerText().catch(() => "")).slice(0, 5000);
  return /no longer accepting|position (has been )?filled|job (posting )?(is )?(closed|no longer available)|couldn'?t find (that|this) job|page (you were looking for )?(was )?not found/i.test(text);
}
