// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";
const mocks = vi.hoisted(() => ({ session: vi.fn(), connection: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getSessionProfile: mocks.session }));
vi.mock("@/lib/flex-inspection-mail", () => ({ flexInspectionMailConnection: mocks.connection }));
beforeEach(() => vi.resetAllMocks());
it("denies unauthenticated, maintenance and viewer callers before checking the gateway", async () => {
  for (const profile of [null, { role: "maintenance_staff" }, { role: "viewer" }]) {
    mocks.session.mockResolvedValueOnce(profile);
    expect((await GET()).status).toBe(403);
  }
  expect(mocks.connection).not.toHaveBeenCalled();
});
it("returns only read-only diagnostic results to an authorized admin without caching", async () => {
  mocks.session.mockResolvedValue({ role: "admin" });
  mocks.connection.mockResolvedValue({ ready: true, code: "connected", contract: 2, ccCount: 2 });
  const response = await GET();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ ready: true, code: "connected", contract: 2, ccCount: 2 });
});
