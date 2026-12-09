import { describe, expect, it } from "vitest";
import { paginate } from "../lib/paginate";

const items = ["a", "b", "c", "d", "e"];

describe("paginate", () => {
  it("shows the first page by default", () => {
    expect(paginate(items, undefined, 2)).toEqual({ items: ["a", "b"], page: 1, pages: 3 });
  });
  it("returns the requested page, with a short last page", () => {
    expect(paginate(items, "2", 2).items).toEqual(["c", "d"]);
    expect(paginate(items, "3", 2).items).toEqual(["e"]);
  });
  it("clamps out-of-range or junk pages", () => {
    expect(paginate(items, "99", 2).page).toBe(3);
    expect(paginate(items, "0", 2).page).toBe(1);
    expect(paginate(items, "abc", 2).page).toBe(1);
  });
  it("treats an empty list as a single empty page", () => {
    expect(paginate([], "2", 2)).toEqual({ items: [], page: 1, pages: 1 });
  });
});
