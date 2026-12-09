// Company/role normalization used to match incoming emails to applications.

const SUFFIXES = /\b(inc|incorporated|llc|ltd|limited|corp|corporation|co|company|gmbh|plc|technologies|technology|labs|group|holdings)\b\.?/g;

export function companyKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[.,'’"()]/g, " ")
    .replace(SUFFIXES, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function roleKey(role: string | null | undefined): string {
  return (role ?? "")
    .toLowerCase()
    .replace(/\b(sr|snr)\b\.?/g, "senior")
    .replace(/\b(jr)\b\.?/g, "junior")
    .replace(/\(.*?\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export type MatchCandidate = { id: number; company_key: string; role: string | null };

/**
 * Pick the best existing application for a (company, role) pair.
 * Same company + compatible role wins; if the email has no role and the company
 * has exactly one application, use that one.
 */
export function pickMatch(
  candidates: MatchCandidate[],
  company: string,
  role: string | null,
): MatchCandidate | null {
  const ck = companyKey(company);
  if (!ck) return null;
  const sameCompany = candidates.filter((c) => c.company_key === ck);
  if (sameCompany.length === 0) return null;
  const rk = roleKey(role);
  if (!rk) return sameCompany.length === 1 ? sameCompany[0] : null;
  const exact = sameCompany.find((c) => roleKey(c.role) === rk);
  if (exact) return exact;
  const loose = sameCompany.find((c) => {
    const ck2 = roleKey(c.role);
    return !ck2 || ck2.includes(rk) || rk.includes(ck2);
  });
  return loose ?? null;
}
