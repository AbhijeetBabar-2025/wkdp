/** JSON.parse that returns `fallback` instead of throwing (also for null/empty input). */
export function safeJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    const v = JSON.parse(s);
    return v === null || v === undefined ? fallback : (v as T);
  } catch {
    return fallback;
  }
}
