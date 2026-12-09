import { afterEach, describe, expect, it, vi } from "vitest";

const completeSignIn = vi.hoisted(() => vi.fn(async () => "/"));
vi.mock("@/lib/signin", () => ({ completeSignIn, localSignInEnabled: () => process.env.LOCAL_SIGNIN === "1" }));
import { POST } from "@/app/api/auth/test-login/route";

const post = (email: string) => {
  const body = new FormData();
  body.set("email", email);
  return POST(new Request("http://localhost/api/auth/test-login", { method: "POST", body }));
};

afterEach(() => {
  vi.unstubAllEnvs();
  completeSignIn.mockClear();
});

describe("POST /api/auth/test-login", () => {
  it("is 404 when only LOCAL_SIGNIN is set", async () => {
    vi.stubEnv("LOCAL_SIGNIN", "1");
    vi.stubEnv("E2E_ACCOUNTS", "");
    expect((await post("a@e2e.test")).status).toBe(404);
    expect(completeSignIn).not.toHaveBeenCalled();
  });

  it("is 404 when only E2E_ACCOUNTS is set", async () => {
    vi.stubEnv("LOCAL_SIGNIN", "");
    vi.stubEnv("E2E_ACCOUNTS", "1");
    expect((await post("a@e2e.test")).status).toBe(404);
    expect(completeSignIn).not.toHaveBeenCalled();
  });

  it("is 400 for a non-@e2e.test address when both are set", async () => {
    vi.stubEnv("LOCAL_SIGNIN", "1");
    vi.stubEnv("E2E_ACCOUNTS", "1");
    expect((await post("real.person@gmail.com")).status).toBe(400);
    expect(completeSignIn).not.toHaveBeenCalled();
  });

  it("signs in an @e2e.test address when both are set", async () => {
    vi.stubEnv("LOCAL_SIGNIN", "1");
    vi.stubEnv("E2E_ACCOUNTS", "1");
    expect((await post("a@e2e.test")).status).toBe(303);
    expect(completeSignIn).toHaveBeenCalledOnce();
  });
});
