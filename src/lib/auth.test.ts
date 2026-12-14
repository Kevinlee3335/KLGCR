// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { middleware } from "@/middleware";
import { getSessionProfile } from "./auth";
import { profileLookupHeader } from "./supabase/session";

const mocks = vi.hoisted(() => ({
  claims: vi.fn(),
  user: vi.fn(),
  profile: vi.fn(),
  middlewareRole: vi.fn(),
  requestHeaders: new Headers(),
}));
vi.mock("next/headers", () => ({ headers: async () => mocks.requestHeaders }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: mocks.user },
    from: () => ({ select: () => ({ eq: (_field: string, id: string) => ({ single: () => mocks.profile(id) }) }) }),
  }),
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, options: { cookies: unknown }) => ({
    auth: { getClaims: () => mocks.claims(options.cookies) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.middlewareRole }) }) }),
  }),
}));

const profile = {
  id: "owner", role: "admin", is_active: true, deleted_at: null,
  profile_blocks: [{ blocks: { code: "A", name: "Block A" } }, { blocks: null }],
};
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "fixture");
  mocks.requestHeaders.set(profileLookupHeader, profile.id);
  mocks.claims.mockResolvedValue({ data: { claims: { sub: profile.id } } });
  mocks.user.mockResolvedValue({ data: { user: { id: profile.id } } });
  mocks.profile.mockResolvedValue({ data: profile });
  mocks.middlewareRole.mockResolvedValue({ data: profile });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("starts the scoped profile read while Auth is still checking, and waits for Auth", async () => {
  const auth = Promise.withResolvers<unknown>();
  mocks.user.mockReturnValueOnce(auth.promise);
  const result = getSessionProfile();
  await vi.waitFor(() => expect(mocks.profile).toHaveBeenCalledWith("owner"));
  auth.resolve({ data: { user: null }, error: { message: "Session ended" } });
  expect(await result).toBeNull();
});

it("keeps profile block access and performs a fresh lookup when the hint is absent or stale", async () => {
  mocks.requestHeaders.delete(profileLookupHeader);
  expect(await getSessionProfile()).toMatchObject({ id: "owner", blocks: [{ code: "A", name: "Block A" }] });
  mocks.requestHeaders.set(profileLookupHeader, "old");
  mocks.profile.mockResolvedValueOnce({ data: { ...profile, id: "old", role: "cleaner" } });
  expect(await getSessionProfile()).toMatchObject({ id: "owner", role: "admin" });
  expect(mocks.profile.mock.calls.map(([id]) => id)).toEqual(["owner", "old", "owner"]);
});

it.each([{ is_active: false }, { deleted_at: "2026-12-01" }, { id: "other" }])("rejects a mismatched or inactive record %j", async fields => {
  mocks.profile.mockResolvedValueOnce({ data: { ...profile, ...fields } });
  expect(await getSessionProfile()).toBeNull();
});

function request(path: string) {
  return new NextRequest("https://example.test" + path, { headers: { [profileLookupHeader]: "old" } });
}

it("overwrites the incoming hint and forwards refreshed cookies without exposing it as a response header", async () => {
  mocks.claims.mockImplementationOnce(async cookies => {
    cookies.setAll([{ name: "refreshed", value: "ok", options: { path: "/" } }]);
    return { data: { claims: { sub: "owner" } } };
  });
  const result = await middleware(request("/admin"));
  expect(result.headers.get("x-middleware-request-" + profileLookupHeader)).toBe("owner");
  expect(result.headers.has(profileLookupHeader)).toBe(false);
  expect(result.headers.get("x-middleware-request-cookie")).toContain("refreshed=ok");
  expect(result.cookies.get("refreshed")?.value).toBe("ok");
  expect(result.headers.get("cache-control")).toBe("private, no-store");
});

it.each([["checkout_viewer", "/checkout-summary"], ["gym_patrol", "/gym"]])("keeps %s redirects and API denials", async (role, home) => {
  mocks.middlewareRole.mockResolvedValue({ data: { ...profile, role } });
  expect((await middleware(request("/admin"))).headers.get("location")).toBe("https://example.test" + home);
  expect((await middleware(request("/api/documents/library"))).status).toBe(403);
});

it("strips hints on a request without verified claims and preserves the login redirect", async () => {
  mocks.claims.mockResolvedValue({ data: null });
  expect((await middleware(request("/login"))).headers.get("x-middleware-request-" + profileLookupHeader)).toBeNull();
  expect((await middleware(request("/admin"))).headers.get("location")).toBe("https://example.test/login?next=%2Fadmin");
});
