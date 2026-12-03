import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RoomEvidence, RoomHistory } from "./room-sections";

const state = vi.hoisted(() => ({
  sign: vi.fn(async (_db: unknown, _bucket: string, photos: { storage_path: string }[]) => photos.map(photo => ({ ...photo, url: `https://evidence.example/${photo.storage_path}` }))),
}));
vi.mock("@/lib/evidence-urls", () => ({ signEvidencePhotos: state.sign }));
const defects = [
  { id: "external", description: "Chair missing", work_scope:"utmspace_reference", utmspace_pdf_source:{sourceId:"DF-external"} },
  { id: "clean", description: "Wardrobe dirty", utmspace_pdf_source: { sourceId: "DF-clean" } },
  { id: "repair", description: "Wall stain", utmspace_pdf_source: { sourceId: "DF-repair" } },
];
const photos = [
  {id:"external-photo",kind:"inspection",storage_path:"utm-chair.jpg",utmspace_pdf_source:{sourceId:"DF-external",title:"Chair missing B510"}},
  { id: "clean-photo", kind: "inspection", storage_path: "cleaning.jpg", defect_id: "clean", utmspace_pdf_source: { title: "Wardrobe dirty B510", sourceId: "DF-clean" } },
  { id: "repair-photo", kind: "inspection", storage_path: "repair.jpg", defect_id: "repair", utmspace_pdf_source: { title: "Wall stain B510", sourceId: "DF-repair" } },
  { id: "unattributed", kind: "inspection", storage_path: "unknown.jpg" },
  { id: "completion", kind: "completion", storage_path: "completion.jpg" },
];
function database(data: unknown) {
  const query = { select: vi.fn(), eq: vi.fn(), order: vi.fn(), then: (resolve: (result: unknown) => unknown) => Promise.resolve({ data }).then(resolve) };
  query.select.mockReturnValue(query); query.eq.mockReturnValue(query); query.order.mockReturnValue(query);
  return { from: vi.fn(() => query) } as unknown as Parameters<typeof RoomEvidence>[0]["db"];
}
beforeEach(() => { state.sign.mockClear(); });

describe("staff room evidence and history", () => {
  it("filters cleaner evidence before requesting signed storage URLs", async () => {
    const html = renderToStaticMarkup(await RoomEvidence({ db: database(photos), id: "room", role: "maintenance_staff", defects }));
    expect(state.sign.mock.calls[0][2].map(photo => photo.storage_path)).toEqual(["repair.jpg", "completion.jpg"]);
    expect(html).toContain("Wall stain B510");
    expect(html).toContain("completion.jpg");
    expect(html).not.toMatch(/Wardrobe dirty|Chair missing|utm-chair\.jpg|cleaning\.jpg|unknown\.jpg/);
  });
  it("retains assigned cleaner evidence while excluding external reference photos", async () => {
    const html = renderToStaticMarkup(await RoomEvidence({ db: database(photos), id: "room", role: "cleaner", defects }));
    expect(state.sign.mock.calls[0][2].map(photo=>photo.storage_path)).toEqual(["cleaning.jpg","repair.jpg","completion.jpg"]);
    expect(html).not.toMatch(/Chair missing|utm-chair\.jpg|unknown\.jpg/);
    expect(html).toContain("Wardrobe dirty B510");
  });
  it("retains event dates and actors without exposing title audit snapshots to either staff role", async () => {
    const events = [
      { id: "audit", action: "confirmed_wording_and_cleaner_scope", notes: '{"oldRoomNotes":"Fan dirty","privateSnapshot":"raw report"}', created_at: "2026-12-01T08:00:00Z", actor: { full_name: "Admin" } },
      { id: "repair", action: "rectification_completed", notes: "Replaced leaking tap", created_at: "2026-12-01T08:00:00Z", actor: { full_name: "Worker" } },
    ];
    for (const role of ["maintenance_staff", "cleaner"] as const) {
      const html = renderToStaticMarkup(await RoomHistory({ db: database(events), id: "room", role }));
      expect(html).toContain("confirmed wording and cleaner scope");
      expect(html).toContain("Admin");
      expect(html).toContain("2026");
      expect(html).toContain("Replaced leaking tap");
      expect(html).not.toMatch(/Fan dirty|privateSnapshot|raw report/);
    }
  });
});
