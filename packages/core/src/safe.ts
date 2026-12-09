// Small input-hardening helpers shared by actions, Gmail and rendering.

/** Only http(s) URLs are allowed into hrefs — blocks javascript:, data:, etc. */
export function safeUrl(input: string | null | undefined): string | null {
  if (!input) return null;
  try {
    const u = new URL(input.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Strip CR/LF so a value can't add extra MIME headers (e.g. "Bcc:"). */
export function headerSafe(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}
