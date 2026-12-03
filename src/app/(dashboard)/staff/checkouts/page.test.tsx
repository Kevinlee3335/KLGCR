// @vitest-environment node
import { prerender } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Page from "./page";

const state = vi.hoisted(() => ({ role: "maintenance_staff", eq: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireRole: async () => ({ id: "worker", role: state.role, username: "worker" }) }));
vi.mock("@/components/app-shell", () => ({ AppShell: ({children}: {children: React.ReactNode}) => <main>{children}</main> }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => {
  const data = [
    { id: "mixed", reference_no: "MIXED", room_no: "B510", status: "rectification", block: {code: "B"}, utmspace_defects: "Fan dirty\nCobwebs on ceiling\nWall stain\nChair missing", defects: [{description:"Fan dirty",status:"open"},{description:"Cobwebs on ceiling",status:"open",work_scope:"housekeeping"},{description:"Wall stain",status:"open"},{description:"Chair missing",status:"open",work_scope:"utmspace_reference"}] },
    { id: "clean", reference_no: "CLEAN-ONLY", room_no: "B511", status: "cleaning", block: {code: "B"}, utmspace_defects: "Floor dirty\nTable dirty\nDoor dirty\nWardrobe dirty\nBed dirty", defects: ["Floor dirty","Table dirty","Door dirty","Wardrobe dirty","Bed dirty"].map(description => ({description,status:"open"})) },
    { id: "external", reference_no: "UTM-ONLY", room_no: "B513", status: "rectification", block: {code: "B"}, utmspace_defects: "Wardrobe moldy", defects: [{description:"Wardrobe moldy",status:"open",work_scope:"utmspace_reference"}] },
    { id: "partial", reference_no: "SOURCE-REPAIR", room_no: "B512", status: "rectification", block: {code: "B"}, utmspace_defects: "Fan dirty\nWindow broken", defects: [{description:"Fan dirty",status:"open"}] },
  ];
  const query = { select: () => query, is: () => query, eq: (column: string, value: string) => {state.eq(column, value); return query;}, order: () => query, then: (resolve: (result: unknown) => unknown) => Promise.resolve({data}).then(resolve) };
  return { from: () => query };
} }));
async function html() {
  const {prelude} = await prerender(await Page({searchParams: Promise.resolve({})}));
  return new Response(prelude).text();
}
beforeEach(() => { state.role = "maintenance_staff"; state.eq.mockClear(); });
describe("assigned check-out room list", () => {
  it("shows maintenance findings and retains unknown source repairs without cleaner-only tasks", async () => {
    const markup = await html();
    expect(markup).toContain("MIXED"); expect(markup).toContain("Wall stain");
    expect(markup).toContain("SOURCE-REPAIR"); expect(markup).toContain("Window broken");
    expect(markup).not.toMatch(/Cobwebs on ceiling|Fan dirty|Floor dirty|Table dirty|Door dirty|Wardrobe dirty|Bed dirty|Chair missing|Wardrobe moldy|UTM-ONLY|CLEAN-ONLY/);
    expect(state.eq).toHaveBeenCalledWith("assigned_to", "worker");
  });
  it("keeps assigned cleaner handovers complete and queries the cleaner assignment", async () => {
    state.role = "cleaner";
    const markup = await html();
    expect(markup).toContain("Cobwebs on ceiling"); expect(markup).toContain("CLEAN-ONLY"); expect(markup).toContain("Floor dirty"); expect(markup).toContain("Fan dirty");
    for (const description of ["Door dirty","Wardrobe dirty","Bed dirty"]) expect(markup).toContain(description);
    expect(markup).not.toMatch(/Wardrobe moldy|Chair missing/);
    expect(markup).toContain("UTM-ONLY");
    expect(markup).toContain("No additional findings.");
    expect(state.eq).toHaveBeenCalledWith("cleaner_id", "worker");
  });
});
