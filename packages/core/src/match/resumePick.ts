const STOP = new Set("the and for with you our are will your from that this have has job role team work years experience about into able using".split(" "));

function tokens(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .split(/[^a-z0-9+#.]+/)
      .filter((w) => w.length >= 2 && !STOP.has(w)),
  );
}

/** Best-fit resume by keyword overlap with the job description (no AI). Ties → default resume. */
export function pickResume(jd: string, resumes: { id: number; text: string; is_default: number }[]): number | null {
  if (!resumes.length) return null;
  const jdT = tokens(jd);
  let best = resumes.find((r) => r.is_default) ?? resumes[0];
  let bestScore = 0;
  for (const r of resumes) {
    const rT = tokens(r.text);
    let overlap = 0;
    for (const w of jdT) if (rT.has(w)) overlap++;
    const score = overlap / Math.sqrt(rT.size || 1);
    if (score > bestScore + 1e-9) [best, bestScore] = [r, score];
  }
  return best.id;
}
