import type { FormField } from "./types";

export type FieldKind =
  | { kind: "profile"; key: string }
  | { kind: "resume" }
  | { kind: "cover_letter" }
  | { kind: "eeo"; key: string }
  | { kind: "consent"; key: string }
  | { kind: "sponsorship" }
  | { kind: "legal_block" }
  | { kind: "ai_policy" }
  | { kind: "free_text" }
  | { kind: "needs_you"; reason: string }
  | { kind: "question" };

const FREE_TEXT_LABEL = /^why\b|why (do|are|would) you|describe|tell us|what (excites|interests|draws)|cover note|in a few sentences/;

// STRONG_LEGAL: terms that always indicate legal blocks, even in textareas
const STRONG_LEGAL = /arbitrat|non-?compete|non-?solicit|electronic signature|e-?signature|sign(ature)? (here|below)|background (check|screening|investigation)|\bcriminal\b|credit check|drug (test|screen)|terms (of|and) (service|use|conditions)|candidate agreement|confidentiality|non-?disclosure|\bnda\b|\bwaive|\bwaiver\b|\bjury\b|restrictive covenant|(text|sms) messages|i (hereby )?agree to (the )?terms/;

// AI_POLICY regex
const AI_POLICY = /\bai (policy|guidelines)\b|\b(ai|artificial intelligence|generative ai|chatgpt|llms?)\b[^?]*\b(polic(y|ies|guidelines)|in (this|your) application)|\b(use[ds]?|using)\b[^?]*\b(ai|artificial intelligence|chatgpt|llms?)\b[^?]*\b(write|writing|complete|prepare|application|answers?)\b/;

// Required textareas (C2, wave 2): SENSITIVE topics first (→ needs_you, or the bank for expectation-phrased salary),
// then an ALLOWLIST of motivational / descriptive prompts for AI free text. Anything else → needs_you.
const TEXT_ELIGIBILITY = /authori[sz]|eligib|sponsor|visa|citizen|work permit|right to work|convict|felony|criminal|arrest|terminated|fired|disciplin|background (check|screen|investigation|verification)|\blegal\b|disab|veteran|\bgender\b|\brace\b|ethnic|\bage\b|how old|\bhealth\b|medical/;
// Current / past pay is never answered for you.
const TEXT_PAST_PAY = /\b(current|currently|present|previous|prior|past|last|existing)\b[^?]*\b(salary|compensation|comp|pay|ctc|base|wages?|rate|ote|equity|earn(ing)?s?)\b|\b(salary|compensation|comp|pay|ctc|base|wages?|rate|ote|equity)\b[^?]*\b(current|previous|prior|past|last|existing) (job|role|employer|company|position)|(salary|compensation|pay|wage) history|how much do you (make|earn)/;
// Expectation-phrased salary questions may use the bank's salary_min.
const TEXT_SALARY_EXPECTATION = /salary expectations?|(expected|desired|target(ed)?)( annual| base| total)? (salary|compensation|pay|ctc)\b|(salary|compensation|pay) expectations?|what are you looking for[^?]*\b(salary|compensation|pay)\b|expectations? (for|on|regarding|around) (salary|compensation|pay)/;
// "experience with compensation systems" names a domain, not a pay question.
const PAY_AS_DOMAIN = /\b(salary|compensation|pay(roll)?|equity|rate|ctc|wage)s? (systems?|tools?|platforms?|software|data|analytics|model(l)?ing|planning|programs?|teams?|benchmarking|structures?|limit(s|ing)?)\b/;
const TEXT_PAY = /salar|compensation|\bcomp\b|\bpay\b|\bctc\b|\brates?\b|\branges?\b|\bbase\b|\bwages?\b|\bote\b|equity|targeting/;
const TEXT_NOTICE = /\bnotice\b|availab|how soon|start date|when (can|could|would|will) you (start|join|begin)|\b(earliest|soonest)\b[^?]*\b(start|join|begin)|(able|available|ready) to (start|join|begin)|\bjoin(ing)? date/;
const TEXT_OTHER_PERSON = /\bmanagers?\b|supervisor|\breferences?\b|\breferees?\b|referr(er|ed|al)|contact (info|information|details) (for|of)|people we (can|could|may) contact|\bfriends?\b|\bfamily\b|\brelatives?\b|\b(anyone|anybody|someone|somebody)\b[^?]*\b(at|here|employed|works?|working)\b|emergency contact/;
const TEXT_LOCATION = /relocat|\bmov(e|ing) to\b|open to moving|commut|\bon-?site\b|office \d+ days/;
// Personal facts the AI must never state for you (grades, identity, employment history specifics, clearances).
const TEXT_PERSONAL_FACTS = /\bgpa\b|\bgrades?\b|transcript|test scores?|\b(sat|act|gre|gmat)\b|\bdegree\b|graduat|pronouns?|date of birth|\bdob\b|employment gaps?|gaps? in (your )?(employment|work|resume|career)|\bleav(e|ing)\b[^?]*\b(role|job|employer|company|position)\b|reason for leaving|why did you leave|clearance|\bnationality\b|\bpassport\b|\breligio/;
const TEXT_ALLOWLIST = /\bwhy\b|tell (us|me)\b|\bdescribe\b|\bshare\b|what (excites|interests|draws|motivates|attracts)|cover letter|additional information|anything else|about yourself|\bexplain\b|walk (us|me) through|example of|most (recent|proud|challenging|impactful)|built or shipped|experience (with|in)\b|\bprojects?\b/;

export function classifyField(f: Pick<FormField, "label" | "type" | "key">): FieldKind {
  const label = f.label.toLowerCase().replace(/[*✱]/g, "").replace(/\s+/g, " ").trim();

  // 1. File fields
  if (f.type === "file") {
    if (/cover/.test(label)) return { kind: "cover_letter" };
    if (/resume|\bcv\b|curriculum/.test(label)) return { kind: "resume" };
    return { kind: "needs_you", reason: "Unknown file upload — needs you" };
  }

  // 2. Textarea handling (profile/eeo/consent rules do NOT apply)
  if (f.type === "textarea") {
    // 3a. Resume/cover letter paste-ins
    if (/resume|\bcv\b|curriculum|cover letter/.test(label)) {
      return { kind: "needs_you", reason: "Paste-in resume/cover letter — needs you" };
    }
    // 3b. Strong legal terms
    if (STRONG_LEGAL.test(label)) return { kind: "legal_block" };
    // 3c. Generic "agree to the"
    if (/\bagree to the\b/.test(label)) return { kind: "legal_block" };
    // 3d. AI policy
    if (AI_POLICY.test(label)) return { kind: "ai_policy" };
    // 3e. Sensitive eligibility / legal / EEO / health
    if (TEXT_ELIGIBILITY.test(label)) return { kind: "needs_you", reason: "Sensitive question — needs you" };
    // 3f. Pay: current/past → you; expectation-phrased → bank salary_min (or you); any other pay question → you.
    if (TEXT_PAST_PAY.test(label)) return { kind: "needs_you", reason: "Current salary — needs you" };
    if (TEXT_SALARY_EXPECTATION.test(label)) return { kind: "profile", key: "salary_min" };
    if (TEXT_PAY.test(label) && !PAY_AS_DOMAIN.test(label)) return { kind: "needs_you", reason: "Pay question — needs you" };
    // 3g. Notice / availability, other people, relocation / location
    if (TEXT_NOTICE.test(label)) return { kind: "needs_you", reason: "Notice period / availability — needs you" };
    if (TEXT_OTHER_PERSON.test(label)) return { kind: "needs_you", reason: "Asks about someone else — needs you" };
    if (TEXT_LOCATION.test(label)) return { kind: "needs_you", reason: "Relocation / location — needs you" };
    if (TEXT_PERSONAL_FACTS.test(label)) return { kind: "needs_you", reason: "Personal fact — needs you" };
    // 3h. AI free text only for recognised motivational / descriptive prompts
    if (TEXT_ALLOWLIST.test(label)) return { kind: "free_text" };
    return { kind: "needs_you", reason: "Open question — needs you" };
  }

  // 3. Non-textarea types (cover letter/resume already handled by type)
  if (/cover letter/.test(label)) return { kind: "cover_letter" };
  if (/resume|\bcv\b|curriculum/.test(label)) return { kind: "resume" };

  // 4. Ordered rules for other types
  // 4a. Strong legal blocks
  if (STRONG_LEGAL.test(label)) return { kind: "legal_block" };

  // 4b. Privacy consent (before generic "agree to the")
  if (/privacy (notice|policy|statement)|data (processing|protection)|gdpr|consent to (the )?(processing|collection|storage)/.test(label)) {
    return { kind: "consent", key: "ack_privacy_notice" };
  }

  // 4c. Certification/accuracy (before generic "agree to the")
  if (/\b(certify|attest)\b|information .*(true|accurate|complete)/.test(label)) {
    return { kind: "consent", key: "certify_accurate" };
  }

  // 4d. Generic "agree to the" (after specific privacy/certify)
  if (/\bagree to the\b/.test(label)) return { kind: "legal_block" };

  // 4e. AI policy
  if (AI_POLICY.test(label)) return { kind: "ai_policy" };

  // 4f. How did you hear (catches "referral source" before other-person check)
  if (/how did you (hear|find|learn)|where did you (hear|find|learn)|referral source/.test(label)) {
    return { kind: "profile", key: "how_did_you_hear" };
  }

  // 4g. Other-person questions (reference/emergency/supervisor/hiring manager)
  if (/\b(reference|references|referrer|emergency contact|supervisor|hiring manager|manager'?s)\b/.test(label)) {
    return { kind: "needs_you", reason: "Asks about someone else — needs you" };
  }

  // 4h. Current salary
  if (/current (salary|compensation|pay|base)/.test(label)) {
    return { kind: "needs_you", reason: "Current salary — needs you" };
  }

  // 4i. Non-US eligibility (only if both non-US place AND eligibility term present)
  const nonUSPlace = /\b(canada|united kingdom|\buk\b|england|britain|europe|\beu\b|australia|india|germany|france|ireland|netherlands|singapore|mexico|brazil|japan|israel|spain|poland|switzerland|sweden)\b/;
  const eligibilityTerm = /authori[sz]|eligib|sponsor|visa|work permit|right to work|citizen/;
  if (nonUSPlace.test(label) && eligibilityTerm.test(label)) {
    return { kind: "needs_you", reason: "Non-US eligibility question — needs you" };
  }

  // 4j. Sponsorship
  if (/sponsor/.test(label)) return { kind: "sponsorship" };

  // 4k. Work authorization (US only)
  if (/authori[sz]ed to work|legally (eligible|authori[sz]ed)|right to work|work authori[sz]ation|eligible to work/.test(label)) {
    return { kind: "profile", key: "work_auth_us" };
  }

  // EEO (with word boundaries for "jury" and "disability")
  if (/\bgender\b|\bsex\b/.test(label)) return { kind: "eeo", key: "gender" };
  if (/\brace\b|ethnic|hispanic|latin[oax]/.test(label)) return { kind: "eeo", key: "race_ethnicity" };
  if (/veteran/.test(label)) return { kind: "eeo", key: "veteran_status" };
  if (/\bdisab/.test(label)) return { kind: "eeo", key: "disability_status" };
  if (/pronoun|sexual orientation|transgender|age range|how old/.test(label)) return { kind: "eeo", key: "decline" };

  // Profile fields
  if (/^(legal |preferred )?first name|given name/.test(label)) return { kind: "profile", key: "first_name" };
  if (/^(legal )?last name|surname|family name/.test(label)) return { kind: "profile", key: "last_name" };
  if (/^(full |legal |your )?name$|full (legal )?name/.test(label)) return { kind: "profile", key: "full_name" };
  if (/e-?mail/.test(label)) return { kind: "profile", key: "email" };
  if (/phone|mobile/.test(label)) return { kind: "profile", key: "phone" };
  if (/^country\b|country (of|where) .*resid|where .*currently resid/.test(label)) return { kind: "profile", key: "country" };
  if (/linkedin/.test(label)) return { kind: "profile", key: "linkedin_url" };
  if (/github/.test(label)) return { kind: "profile", key: "github_url" };
  if (/portfolio|personal (web)?site|^website/.test(label)) return { kind: "profile", key: "portfolio_url" };
  if (/current (or previous |or most recent )?(company|employer)|previous employer|^(current )?company$|^org/.test(label)) {
    return { kind: "profile", key: "current_company" };
  }
  if (/current (or previous |or most recent )?(job )?title/.test(label)) return { kind: "profile", key: "current_title" };
  if (/start date|earliest .*start|when can you start|available to start/.test(label)) return { kind: "profile", key: "start_date" };
  if (/salary|compensation expectation|desired (pay|compensation)/.test(label)) return { kind: "profile", key: "salary_min" };
  if (/current location|^location$|^city\b|where are you (currently )?(based|located)\??$/.test(label)) {
    return { kind: "profile", key: "city" };
  }

  // 4k. Free text or question fallback
  if (FREE_TEXT_LABEL.test(label)) return { kind: "free_text" };
  return { kind: "question" };
}

const norm = (s: string) => s.toLowerCase().replace(/['’]/g, "'").replace(/\s+/g, " ").trim();
const DECLINE = /decline|prefer not|don'?t wish|do not wish|not (want )?to (say|answer|disclose|identify)|choose not/;

/** Pick the option that means `value`; null when nothing fits (never a wrong option). */
export function chooseOption(options: string[], value: string): string | null {
  const v = norm(value);
  if (!v) return null;
  const exact = options.find((o) => norm(o) === v);
  if (exact) return exact;
  if (DECLINE.test(v)) return options.find((o) => DECLINE.test(norm(o))) ?? null;
  const prefix = options.filter((o) => norm(o).startsWith(v + ",") || norm(o).startsWith(v + " ") || norm(o).startsWith(v + "."));
  return prefix.length === 1 ? prefix[0] : null;
}
