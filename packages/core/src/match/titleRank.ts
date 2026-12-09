import { z } from "zod";
import { safeJson } from "../json";
import { getPref, targetTitles } from "../engine/prefs";

/**
 * Cheap, explainable title ranking, no AI (idea from AIHawk's search plan). A plan has nodes
 * (things the user wants in a title, like the role or seniority), each with a weight and wordings
 * ("forms"). A form that appears in the title as a whole phrase is worth
 * node weight × form weight × rarity, where rarity is the average IDF of its words over the batch.
 * Each node counts once, by its best form, log-scaled. Arcs then multiply the whole score
 * (e.g. "devops" × 0.2 keeps a DevOps role from outranking an ML role).
 */
export const SearchPlanSchema = z.object({
  nodes: z.array(
    z.object({
      id: z.string().min(1),
      weight: z.number().min(0).max(1),
      forms: z.array(z.object({ text: z.string().min(1), weight: z.number().min(0).max(1) })),
    }),
  ),
  arcs: z.array(z.object({ when: z.string().min(1), multiplier: z.number().min(0).max(1), why: z.string().optional() })),
});
export type SearchPlan = z.infer<typeof SearchPlanSchema>;

export type TitleRank = { score: number; hits: { node: string; form: string; points: number }[]; arcs: { when: string; multiplier: number }[] };

const norm = (s: string) => ` ${s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9+#]+/g, " ").trim()} `;
const words = (s: string) => norm(s).trim().split(" ").filter(Boolean);
const round = (n: number) => Math.round(n * 1000) / 1000;

export function planFromTitles(titles: string[]): SearchPlan {
  return { nodes: titles.map((t) => ({ id: t, weight: 1, forms: [{ text: t, weight: 1 }] })), arcs: [] };
}

/** The saved plan ("Build from my resume"), else one node per target title. */
export function currentPlan(): SearchPlan {
  const saved = SearchPlanSchema.safeParse(safeJson<unknown>(getPref("search_plan"), null));
  if (saved.success && saved.data.nodes.length) return saved.data;
  return planFromTitles(targetTitles().titles);
}

/** Rank a batch of titles together: rarity is measured over this batch. */
export function rankTitles(titles: string[], plan: SearchPlan): TitleRank[] {
  const normed = titles.map(norm);
  const df = new Map<string, number>();
  for (const t of normed) for (const w of new Set(words(t))) df.set(w, (df.get(w) ?? 0) + 1);
  const n = titles.length;
  const idf = (w: string) => Math.log((n + 1) / ((df.get(w) ?? 0) + 1)) + 1;
  const rarity = (form: string) => {
    const ws = words(form);
    return ws.length ? ws.reduce((s, w) => s + idf(w), 0) / ws.length : 0;
  };

  return normed.map((t) => {
    const hits: TitleRank["hits"] = [];
    let total = 0;
    for (const node of plan.nodes) {
      let best: { form: string; points: number } | null = null;
      for (const f of node.forms) {
        const phrase = norm(f.text);
        if (phrase.trim() === "" || !t.includes(phrase)) continue;
        const points = node.weight * f.weight * rarity(f.text);
        if (points > 0 && (!best || points > best.points)) best = { form: phrase.trim(), points };
      }
      if (!best) continue;
      const scaled = Math.log1p(best.points);
      total += scaled;
      hits.push({ node: node.id, form: best.form, points: round(scaled) });
    }
    if (!hits.length) return { score: 0, hits: [], arcs: [] };
    const arcs = plan.arcs.filter((a) => t.includes(norm(a.when))).map((a) => ({ when: a.when, multiplier: a.multiplier }));
    for (const a of arcs) total *= a.multiplier;
    return { score: round(total), hits, arcs };
  });
}
