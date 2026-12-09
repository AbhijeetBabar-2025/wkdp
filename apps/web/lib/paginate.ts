/** Slices `all` to a 1-based page read from a query param, clamping junk or out-of-range values. */
export function paginate<T>(all: T[], param: string | string[] | undefined, size: number) {
  const pages = Math.max(1, Math.ceil(all.length / size));
  const asked = Number.parseInt(typeof param === "string" ? param : "", 10);
  const page = Math.min(pages, Math.max(1, Number.isNaN(asked) ? 1 : asked));
  return { items: all.slice((page - 1) * size, page * size), page, pages };
}
