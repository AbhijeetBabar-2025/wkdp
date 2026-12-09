import type { AgentModel, AgentReply, AgentRequest } from "../../src/apply/agent";

// A scripted stand-in for the apply agent's model: tests never call a real AI.

let n = 0;
export const toolCall = (name: string, input: Record<string, unknown>) => ({ type: "tool_use", id: `t${++n}`, name, input, caller: null });
export const reply = (...content: unknown[]): AgentReply => ({ stop_reason: content.some((c) => (c as { type: string }).type === "tool_use") ? "tool_use" : "end_turn", content: content as AgentReply["content"] });

/** The latest tool result (or nudge) text the model would see. */
export const lastResult = (req: AgentRequest): string => {
  const m = req.messages.at(-1)!;
  if (typeof m.content === "string") return m.content;
  const r = (Array.isArray(m.content) ? m.content : []).find((b) => b.type === "tool_result") as { content?: unknown } | undefined;
  return String(r?.content ?? "");
};

/** Find a ref in a look listing by its label. */
export const refOf = (listing: string, label: RegExp) => {
  const line = listing.split("\n").find((l) => /^\[\d+\]/.test(l) && label.test(l));
  if (!line) throw new Error(`no control matching ${label} in:\n${listing}`);
  return /^\[(\d+)\]/.exec(line)![1];
};

/** Each step gets the request and returns the next reply; the last step repeats. */
export const scripted = (steps: ((req: AgentRequest) => AgentReply)[]): AgentModel & { requests: AgentRequest[] } => {
  const requests: AgentRequest[] = [];
  let i = 0;
  const m = async (req: AgentRequest) => {
    requests.push(structuredClone(req));
    return steps[Math.min(i++, steps.length - 1)](req);
  };
  return Object.assign(m, { requests });
};

/** Fills tests/fixtures/forms/agent-form.html completely, then hands back the submit control. */
export const fillsAgentForm = () =>
  scripted([
    () => reply(toolCall("look", {})),
    (req) => reply(toolCall("click", { ref: refOf(lastResult(req), /Apply for this job/) })),
    () => reply(toolCall("look", {})),
    (req) => {
      const l = lastResult(req);
      return reply(
        toolCall("fill", { ref: refOf(l, /First name/), value: "Ada" }),
        toolCall("fill", { ref: refOf(l, /Last name/), value: "Lovelace" }),
        toolCall("fill", { ref: refOf(l, /Email/), value: "a@example.com" }),
        toolCall("choose", { ref: refOf(l, /select "Country"/), option: "Canada" }),
        toolCall("upload", { ref: refOf(l, /Resume/), file: "resume" }),
        toolCall("fill", { ref: refOf(l, /Why do you want/), value: "I build LLM products." }),
        toolCall("check", { ref: refOf(l, /remotely\? › Yes/), checked: true }),
        toolCall("check", { ref: refOf(l, /I agree/), checked: true }),
      );
    },
    () => reply(toolCall("look", {})),
    (req) => reply({ type: "text", text: "All filled." }, toolCall("finish_form", { status: "ready", blocked_by: "none", summary: "Filled everything.", submit_ref: refOf(lastResult(req), /Submit application/), missing: [] })),
  ]);
