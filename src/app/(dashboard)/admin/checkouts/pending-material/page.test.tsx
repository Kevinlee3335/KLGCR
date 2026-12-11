// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { createClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";
import Page from "./page";

const mocks = vi.hoisted(() => ({ db: vi.fn(), role: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireRole: mocks.role }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.db }));
vi.mock("@/components/app-shell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const room = "00000000-0000-4000-8000-000000000001";
const worker = "00000000-0000-4000-8000-000000000002";
function useResponses(...responses: unknown[][]) {
  const calls: URL[] = [];
  const fetch = async (url: RequestInfo | URL) => {
    calls.push(new URL(String(url)));
    const result = responses.shift();
    if (!result) throw Error("Unexpected read");
    return Response.json(result);
  };
  mocks.db.mockResolvedValue(createClient("https://rooms.example", "test-key", {
    auth: { autoRefreshToken:false, persistSession:false }, global: { fetch },
  }));
  return calls;
}

beforeEach(() => { mocks.role.mockResolvedValue({role:"admin"}); });
it("applies both filters before fetching only the displayed rooms' outstanding items", async () => {
  const calls = useResponses([{id:room,block:"D",room_no:"303",maintenance:"Worker"}], [{
    id:"request",request_no:"MR-7",checkout_room_id:room,note:"",items:[
      {id:"a",other_item_name:"Fitting",requested_qty:2,approved_qty:2,issued_qty:0,item:null},
      {id:"b",other_item_name:"Already issued",requested_qty:1,approved_qty:1,issued_qty:1,item:null},
    ],
  }]);
  const html = renderToStaticMarkup(await Page({searchParams:Promise.resolve({room,staff:worker})}));
  expect(calls.map(url => url.pathname)).toEqual(["/rest/v1/checkout_pending_material_rooms","/rest/v1/material_requests"]);
  expect(calls[0].searchParams.get("id")).toBe("eq."+room);
  expect(calls[0].searchParams.get("assigned_to")).toBe("eq."+worker);
  expect(calls[1].searchParams.get("checkout_room_id")).toBe("in.("+room+")");
  expect(html).toContain("Block D · 303");
  expect(html).toContain("Awaiting issue");
  expect(html).not.toContain("Already issued");
  expect(mocks.role).toHaveBeenCalledWith(["admin","management_viewer"]);
});
it("filters unassigned rooms in the database and skips request reads on empty lists or invalid links", async () => {
  const calls = useResponses([]);
  const html = renderToStaticMarkup(await Page({searchParams:Promise.resolve({staff:"name:Unassigned"})}));
  expect(html).toContain("No rooms pending material.");
  expect(calls).toHaveLength(1);
  expect(calls[0].searchParams.get("assigned_to")).toBe("is.null");
  const invalidCalls = useResponses();
  const invalid = renderToStaticMarkup(await Page({searchParams:Promise.resolve({room:"invalid"})}));
  expect(invalid).toContain("No rooms pending material.");
  expect(invalidCalls).toHaveLength(0);
});
