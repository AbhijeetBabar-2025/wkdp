import { scoped } from "@/lib/session";
import { BANK_FIELDS, getAnswers } from "@offerward/core/apply/answers";
import { ResultForm } from "./ResultForm";
import { saveAnswersAction } from "@/app/engine-actions";

const GROUPS = { contact: "Contact", work: "Work", eligibility: "Eligibility (never guessed)", eeo: "Voluntary self-ID", consent: "Consents" } as const;

export async function AnswersBank() {
  return scoped(() => {
    const a = getAnswers();
    return (
      <section id="answers" className="card mt-8 p-5">
        <h2 className="mb-1 text-xl font-bold">🧾 Answers bank</h2>
        <p className="mb-4 text-sm text-muted">The bot only ever answers application questions from here. Anything not covered goes to Needs you.</p>
        <ResultForm action={saveAnswersAction} submitLabel="Save answers" className="flex flex-col gap-6">
          {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((g) => (
            <fieldset key={g} className="grid gap-3 sm:grid-cols-2">
              <legend className="kicker mb-2 !text-ink">{GROUPS[g]}</legend>
              {BANK_FIELDS.filter((f) => f.group === g).map((f) => (
                <label key={f.key}>
                  <span className="label">{f.label}{f.essential ? " *" : ""}</span>
                  {f.options ? (
                    <select name={f.key} defaultValue={a[f.key]} className="input">
                      <option value="">—</option>
                      {f.options.map((o) => <option key={o}>{o}</option>)}
                    </select>
                  ) : (
                    <input name={f.key} defaultValue={a[f.key]} className="input" />
                  )}
                </label>
              ))}
            </fieldset>
          ))}
        </ResultForm>
      </section>
    );
  });
}
