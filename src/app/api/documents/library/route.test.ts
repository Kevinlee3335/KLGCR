// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({ profile: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getSessionProfile: mocks.profile }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc }) }));

function read(search = "") { return GET(new Request("https://example.test/api/documents/library?" + search)); }
beforeEach(() => {
  mocks.profile.mockReset().mockResolvedValue({ role: "admin" });
  mocks.rpc.mockReset().mockResolvedValue({ data: { documents: [] }, error: null });
});

it("requires an authorized account and only allows administrators to request bulk IDs", async () => {
  mocks.profile.mockResolvedValueOnce(null).mockResolvedValueOnce({ role: "gym_patrol" }).mockResolvedValueOnce({ role: "management_viewer" });
  expect((await read()).status).toBe(401);
  expect((await read()).status).toBe(403);
  expect((await read("selection=1")).status).toBe(403);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it("passes one page and all literal filters to the invoker RPC without caching private data", async () => {
  mocks.profile.mockResolvedValue({ role: "maintenance_staff" });
  const response = await read("page=3&block=D&level=5&format=CAD&category=Clinic+Plans&search=20%25_%20A");
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(response.status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith("document_library_page",{
    p_category:"Clinic Plans",p_block:"D",p_level:"5",p_format:"CAD",p_search:"20%_ A",p_page:3,p_selection:false,
  });
});
it("validates page numbers and does not label a query error as an empty archive", async () => {
  expect((await read("page=Infinity")).status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();
  mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "Unavailable" } });
  const response = await read();
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ data: null, error: "Unavailable" });
});
