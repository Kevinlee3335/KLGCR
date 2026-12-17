/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckoutPdfRoomInput } from "./checkout-pdf-import";

const state = vi.hoisted(() => ({
  role: "admin", tables: {} as Record<string, any[]>, rpc: vi.fn(), sign: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireRole: async (roles: string[]) => {
  if (!roles.includes(state.role)) throw new Error("Forbidden");
  return { id: "11111111-1111-4111-8111-111111111111" };
} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (value: string) => { throw new Error(value); } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  rpc: state.rpc,
  storage: { from: () => ({ createSignedUploadUrl: state.sign }) },
  from: (table: string) => {
    const filters: ((row: any) => boolean)[] = [];
    const result = () => ({ data: (state.tables[table] || []).filter(row => filters.every(filter => filter(row))), error: null });
    const query: any = {
      select: () => query,
      eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query; },
      is: (key: string, value: unknown) => { filters.push(row => (row[key] ?? null) === value); return query; },
      in: (key: string, values: unknown[]) => { filters.push(row => values.includes(key === "utmspace_pdf_source->pmCorrectionReference->>sourceId"
        ? row.utmspace_pdf_source?.pmCorrectionReference?.sourceId : row[key])); return query; },
      maybeSingle: async () => ({ ...result(), data: result().data[0] || null }),
      then: (resolve: any) => Promise.resolve(result()).then(resolve),
    };
    return query;
  },
}) }));
import { prepareCheckoutPdfRoom, finishCheckoutPdfRoom, getCheckoutPdfReinspectionCandidate } from "@/app/(dashboard)/admin/checkouts/pdf-actions";

const input = (): CheckoutPdfRoomInput => ({ blockId: 1, blockCode: "A", roomNo: "A207", filename: "historical.pdf",
  fileHash: "b".repeat(64), defects: [{ sourceId: "DF-2026-0321", originalItem: "Kebersihan Dinding",
    originalFinding: "Terkopek", originalAction: "Cat masih terkopek", sourceStatus: "Belum Dibaiki",
    description: "Wall paint peeling", title: "Wall paint peeling A207", reportedDate: "2026-11-04", pageNumber: 14,
    photos: [{ label: "before", sourcePage: 14, type: "image/jpeg", size: 1024 },
      { label: "after", sourcePage: 14, type: "image/jpeg", size: 2048 }] }] });
const importId = "22222222-2222-4222-8222-222222222222";
const path = (index: number) => `pdf-import/11111111-1111-4111-8111-111111111111/${importId}/33333333-3333-4333-8333-33333333333${index}.jpg`;

beforeEach(() => {
  state.role = "admin";
  state.tables = { blocks: [{ id: 1, code: "A" }], checkout_rooms: [], checkout_defects: [] };
  state.rpc.mockReset().mockResolvedValue({ data: { created: true, roomId: "saved-room" }, error: null });
  state.sign.mockReset().mockResolvedValue({ data: { token: "signed" }, error: null });
});

describe("PDF import server boundaries", () => {
  it("prepares only staged photo uploads and creates no database task", async () => {
    const result = await prepareCheckoutPdfRoom(input());
    expect(result).toHaveProperty("uploads");
    if (!("uploads" in result) || !result.uploads) throw new Error("Expected uploads");
    expect(result.uploads).toHaveLength(2);
    expect(result.uploads.map(photo => photo.photoIndex)).toEqual([0, 1]);
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it("retains current room aliases and already imported source references", async () => {
    state.tables.checkout_rooms.push({ id: "active", block_id: 1, room_no: "A-207" });
    expect(await prepareCheckoutPdfRoom(input())).toMatchObject({ skipped: true, roomId: "active" });
    state.tables.checkout_rooms = [];
    state.tables.checkout_defects.push({ utmspace_source_key: "A:A207:DF-2026-0321", checkout_room_id: "historic" });
    expect(await prepareCheckoutPdfRoom(input())).toMatchObject({ skipped: true, roomId: "historic" });
    expect(state.sign).not.toHaveBeenCalled();
  });
  it("preserves real PM references in source-key checks and staged photo associations", async () => {
    const value = input();
    const sourceId = "PM-2026-0370-ITEM-3";
    Object.assign(value.defects[0], { sourceId, inspectionId: "PM-2026-0370", sourceStatus: "Not OK" });
    expect(await prepareCheckoutPdfRoom(value)).toMatchObject({uploads: [
      expect.objectContaining({sourceId,photoIndex:0}), expect.objectContaining({sourceId,photoIndex:1}),
    ]});
    const paths = [0,1].map(photoIndex => ({path:path(photoIndex),sourceId,photoIndex}));
    expect(await finishCheckoutPdfRoom(value,importId,paths)).toMatchObject({created:true});
    expect(state.rpc.mock.calls[0][1].p_room.defects[0]).toMatchObject({sourceId,inspectionId:"PM-2026-0370"});
    state.tables.checkout_defects.push({utmspace_source_key:"A:A207:"+sourceId,checkout_room_id:"saved-pm-room"});
    expect(await prepareCheckoutPdfRoom(value)).toMatchObject({skipped:true,roomId:"saved-pm-room"});
    state.tables.checkout_defects = [];
    state.tables.checkout_rooms.push({id:"active",block_id:1,room_no:"A207"});
    expect(await prepareCheckoutPdfRoom(value)).toMatchObject({skipped:true,roomId:"active"});
  });
  it("discovers a newer eligible PM Ready room without mutation; confirmation is explicit",async()=>{
    const value=input();
    Object.assign(value.defects[0],{sourceId:"PM-2026-0321-ITEM-2",inspectionId:"PM-2026-0321",reportedDate:"2025-12-14"});
    const roomId="00000000-0000-4000-8000-000000000325",readyAt="2025-12-07T08:30:18.970678+00:00";
    state.tables.checkout_rooms.push({id:roomId,room_no:"A-207",block_id:1,status:"ready_for_occupancy",ready_at:readyAt,batch_id:"current",reference_no:"REF-A207"});
    state.tables.checkout_batches=[{id:"current",state:"active"}];
    state.tables.checkout_defects.push({checkout_room_id:roomId,description:"Wall moldy",status:"rectified",work_scope:"maintenance",utmspace_pdf_source:{inspectionId:"PM-2026-0100"}});
    state.tables.checkout_paint_tasks=[{checkout_room_id:roomId,status:"completed"}];
    const snapshot=JSON.stringify(state.tables);
    expect(await getCheckoutPdfReinspectionCandidate(value)).toEqual({roomId,readyAt,referenceNo:"REF-A207"});
    expect(state.sign).not.toHaveBeenCalled();expect(state.rpc).not.toHaveBeenCalled();expect(JSON.stringify(state.tables)).toBe(snapshot);
    expect(await prepareCheckoutPdfRoom(value)).toMatchObject({skipped:true,roomId});
    const confirmed={...value,reinspectRoomId:roomId,reinspectReadyAt:readyAt};
    expect(await prepareCheckoutPdfRoom({...confirmed,reinspectReadyAt:"2025-12-07T08:30:18.970679+00:00"})).toHaveProperty("error");
    expect(await prepareCheckoutPdfRoom(confirmed)).toHaveProperty("uploads");
    state.rpc.mockResolvedValue({data:{created:true,roomId,reopened:true},error:null});
    expect(await finishCheckoutPdfRoom(confirmed,importId,[0,1].map(photoIndex=>({path:path(photoIndex),sourceId:value.defects[0].sourceId,photoIndex})))).toMatchObject({created:true,roomId,reopened:true});
    expect(state.rpc.mock.calls[0][1].p_room).toMatchObject({reinspectRoomId:roomId,reinspectReadyAt:readyAt});
    state.tables.checkout_paint_tasks[0].status="in_progress";
    expect(await getCheckoutPdfReinspectionCandidate(value)).toEqual({candidate:null});
    expect(await prepareCheckoutPdfRoom(confirmed)).toHaveProperty("error");
    state.tables.checkout_paint_tasks[0].status="completed";
    state.tables.checkout_defects[0].status="open";
    expect(await getCheckoutPdfReinspectionCandidate(value)).toEqual({candidate:null});
    state.tables.checkout_defects[0].status="rectified";
    state.tables.checkout_defects[0].utmspace_pdf_source.inspectionId="PM-2026-0321";
    expect(await getCheckoutPdfReinspectionCandidate(value)).toEqual({candidate:null});
    state.tables.checkout_defects[0].utmspace_pdf_source.inspectionId="PM-2026-0100";
    state.tables.checkout_rooms.push({...state.tables.checkout_rooms[0],id:"duplicate"});
    expect(await getCheckoutPdfReinspectionCandidate(value)).toHaveProperty("error");
    state.tables.checkout_rooms.pop();
    value.defects[0].reportedDate="2025-12-07";
    expect(await getCheckoutPdfReinspectionCandidate(value)).toEqual({candidate:null});
    state.role="management_viewer";
    await expect(getCheckoutPdfReinspectionCandidate(value)).rejects.toThrow("Forbidden");
  });
  it("reports signing failure without creating a partial room", async () => {
    state.sign.mockResolvedValue({ data: null, error: { message: "Storage unavailable" } });
    expect(await prepareCheckoutPdfRoom(input())).toEqual({ error: "Storage unavailable" });
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it("rejects malformed, missing, duplicated and foreign photo mappings before the RPC", async () => {
    for (const paths of [null, [null], [], [{ path: path(0), sourceId: "DF-2026-0321", photoIndex: 0 }],
      [{ path: path(0), sourceId: "DF-2026-0321", photoIndex: 0 }, { path: path(0), sourceId: "DF-2026-0321", photoIndex: 1 }],
      [{ path: "foreign/photo.jpg", sourceId: "DF-2026-0321", photoIndex: 0 }, { path: path(1), sourceId: "DF-2026-0321", photoIndex: 1 }],
    ]) {
      expect(await finishCheckoutPdfRoom(input(), importId, paths as any)).toHaveProperty("error");
    }
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it("sends original status and both source photo labels to one atomic import", async () => {
    const paths = [0, 1].map(photoIndex => ({ path: path(photoIndex), sourceId: "DF-2026-0321", photoIndex }));
    expect(await finishCheckoutPdfRoom(input(), importId, paths)).toMatchObject({ created: true, roomId: "saved-room" });
    expect(state.rpc).toHaveBeenCalledOnce();
    expect(state.rpc.mock.calls[0][1].p_room.defects[0]).toMatchObject({ sourceStatus: "Belum Dibaiki", photos: [
      expect.objectContaining({ label: "before" }), expect.objectContaining({ label: "after" }),
    ] });
  });
  it("keeps failed finalization retryable and does not claim it succeeded", async () => {
    const value = input(); value.defects[0].photos = [];
    state.rpc.mockResolvedValue({ data: null, error: { message: "Batch reports are being generated" } });
    expect(await finishCheckoutPdfRoom(value, importId, [])).toEqual({ error: "Batch reports are being generated" });
    state.rpc.mockResolvedValue({ data: { created: false, roomId: "existing", reason: "Already imported" }, error: null });
    expect(await finishCheckoutPdfRoom(value, importId, [])).toMatchObject({ created: false, roomId: "existing" });
  });
  it("blocks read-only users before signing, querying or saving", async () => {
    state.role = "management_viewer";
    await expect(prepareCheckoutPdfRoom(input())).rejects.toThrow("Forbidden");
    await expect(finishCheckoutPdfRoom(input(), importId, [])).rejects.toThrow("Forbidden");
    expect(state.rpc).not.toHaveBeenCalled(); expect(state.sign).not.toHaveBeenCalled();
  });
});

describe("bulk PM correction references and preview restrictions", () => {
  function corrected(): CheckoutPdfRoomInput {
    const value = input(), item = value.defects[0];
    return { ...value, defects: [{
      ...item, sourceId: "PM-2026-0370-ITEM-3", inspectionId:"PM-2026-0370",
      pmSourceResponsibility:"K-Hotel", originalAction:"Tanggungjawab (PM): K-Hotel", sourceStatus:"Not OK",
      pmCorrectionReference: { sourceId:"DF-2026-0321", reportedDate:"2026-11-04", sourceStatus:"Baru", pageNumber:15, y:321, pic:"K-Hotel" },
      conflictingDetails:[{originalItem:item.originalItem,originalFinding:item.originalFinding,sourceStatus:"Baru",originalAction:"Source DF: DF-2026-0321 · PIC: K-Hotel · Tarikh Aduan: 2026-11-04 · Tarikh Siap: -",pageNumber:15}],
    }] };
  }
  it("shows preview-only diagnostics without turning them into a valid write", async () => {
    const value = corrected();
    value.defects[0] = { ...value.defects[0], description:"", title:"", importBlockReason:"Source responsibility requires review." };
    expect(await getCheckoutPdfReinspectionCandidate(value)).toEqual({ candidate:null });
    expect(await prepareCheckoutPdfRoom(value)).toHaveProperty("error");
    expect(await finishCheckoutPdfRoom(value,importId,[])).toHaveProperty("error");
    expect(state.sign).not.toHaveBeenCalled();
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it("blocks existing exact DF aliases at candidate, prepare and finish without altering old work", async () => {
    const value = corrected();
    const paths = [0,1].map(photoIndex=>({path:path(photoIndex),sourceId:value.defects[0].sourceId,photoIndex}));
    state.tables.checkout_defects.push({ utmspace_source_key:"A:A207:DF-2026-0321", checkout_room_id:"historic" });
    const snapshot = JSON.stringify(state.tables);
    expect(await getCheckoutPdfReinspectionCandidate(value)).toHaveProperty("blockedReason");
    expect(await prepareCheckoutPdfRoom(value)).toHaveProperty("error");
    expect(await finishCheckoutPdfRoom(value,importId,paths)).toHaveProperty("error");
    expect(state.sign).not.toHaveBeenCalled();
    expect(state.rpc).not.toHaveBeenCalled();
    expect(JSON.stringify(state.tables)).toBe(snapshot);
  });
  it("retains the genuine DF action register reference but writes only the stable PM identity", async () => {
    const value = corrected(), sourceId=value.defects[0].sourceId;
    const paths=[0,1].map(photoIndex=>({path:path(photoIndex),sourceId,photoIndex}));
    expect(await prepareCheckoutPdfRoom(value)).toHaveProperty("uploads");
    expect(await finishCheckoutPdfRoom(value,importId,paths)).toMatchObject({created:true});
    expect(state.rpc.mock.calls[0][1].p_room.defects).toHaveLength(1);
    expect(state.rpc.mock.calls[0][1].p_room.defects[0]).toMatchObject({sourceId,pmCorrectionReference:{sourceId:"DF-2026-0321",sourceStatus:"Baru"}});
  });
});

it("blocks a legacy DF whose genuine source reference was already kept in an imported PM finding", async () => {
  state.tables.checkout_defects.push({utmspace_source_key:"A:A207:PM-2026-0370-ITEM-3",
    utmspace_pdf_source:{pmCorrectionReference:{sourceId:"DF-2026-0321"}}});
  const value=input();
  expect(await prepareCheckoutPdfRoom(value)).toHaveProperty("error");
  expect(await finishCheckoutPdfRoom(value,importId,[0,1].map(photoIndex=>({path:path(photoIndex),sourceId:value.defects[0].sourceId,photoIndex})))).toHaveProperty("error");
  expect(state.sign).not.toHaveBeenCalled();
  expect(state.rpc).not.toHaveBeenCalled();
});


describe("Kevin-confirmed pending PM append", () => {
  const target = "e006c29b-c3ba-4e9a-8172-85097b6c9f48";
  const batch = "0df540af-aa11-4e3d-bc56-3ff55b2327aa";
  const pm = "PM-2026-0491";
  const oldIds = [1,5,6,14,15].map(item => `${pm}-ITEM-${item}`);
  const pending = `${pm}-ITEM-24`;
  const original = (sourceId: string) => ({ sourceId, inspectionId: pm,
    originalItem: "Kebersihan Lantai", originalFinding: "Kotor", originalAction: "Tanggungjawab (PM): K-Hotel",
    pmSourceResponsibility: "K-Hotel" as const, sourceStatus: "Not OK", description: "Floor dirty",
    title: "Floor dirty A220", reportedDate: "2026-12-15", pageNumber: 2, photos: [] });
  const pendingInput = (): CheckoutPdfRoomInput => {
    const d = original(pending);
    return {blockId:1,blockCode:"A",roomNo:"A220",filename:"pending.pdf",fileHash:"a".repeat(64),
      defects:[{...d, originalItem:"Rak Buku",originalFinding:"Berhabuk",originalAction:"Tanggungjawab (PM): UTMSPACE",
        pmSourceResponsibility:"UTMSPACE",description:"Bookshelf dusty",title:"Bookshelf dusty A220",
        pmCorrectionReference:{sourceId:"DF-2026-1667",reportedDate:"2026-12-15",sourceStatus:"Baru",pageNumber:3,y:200},
        conflictingDetails:[{originalItem:"Rak Buku",originalFinding:"Berhabuk",originalAction:"Source DF: DF-2026-1667 · Baru",sourceStatus:"Baru",pageNumber:3}]}]};
  };
  const fullInput = (): CheckoutPdfRoomInput => ({...pendingInput(),defects:[...oldIds.map(original),...pendingInput().defects]});
  const saved = (d: CheckoutPdfRoomInput["defects"][number]) => ({source:"utmspace",checkout_room_id:target,
    utmspace_source_id:d.sourceId,utmspace_source_key:`A:A220:${d.sourceId}`,utmspace_pdf_source:d});
  function current() {
    state.tables.checkout_batches = [{id:batch,state:"active"}];
    state.tables.checkout_rooms = [{id:target,block_id:1,room_no:"A220",batch_id:batch,status:"rectification",ready_at:null,cleaner_id:null}];
    state.tables.checkout_defects = oldIds.map(id => saved(original(id)));
  }
  it("finds only exact prior saved original sources in full report; appends no room reset",async()=>{
    current();
    expect(await getCheckoutPdfReinspectionCandidate(fullInput())).toEqual({appendRoomId:target,alreadySavedSourceIds:oldIds});
    expect(state.rpc).not.toHaveBeenCalled();
    expect(await prepareCheckoutPdfRoom(pendingInput())).toMatchObject({uploads:[]});
    state.rpc.mockResolvedValue({data:{created:true,roomId:target,appended:true,alreadySavedSourceIds:[...oldIds,pending]},error:null});
    expect(await finishCheckoutPdfRoom(pendingInput(),importId,[])).toMatchObject({created:true,roomId:target,appended:true,alreadySavedSourceIds:[...oldIds,pending]});
    expect(state.rpc).toHaveBeenCalledWith("import_checkout_pdf_room",expect.objectContaining({
      p_room:expect.objectContaining({appendRoomId:target,defects:[expect.objectContaining({sourceId:pending,
        confirmedResponsibility:{decision:"kevin-2026-12-17-pending-pm",scope:"housekeeping",approvedBy:"Kevin",confirmedDate:"2026-12-17",originalResponsibility:"UTMSPACE"}})]})}));
  });
  it("refuses mismatch in earlier saved source provenance before signed staging",async()=>{
    current();
    const full=fullInput();full.defects[0].originalFinding="Unrelated source";
    expect(await getCheckoutPdfReinspectionCandidate(full)).toMatchObject({error:expect.stringContaining("do not match")});
    expect(state.rpc).not.toHaveBeenCalled();
    state.tables.checkout_defects.pop();
    expect(await prepareCheckoutPdfRoom(pendingInput())).toMatchObject({error:expect.stringContaining("family changed")});
    expect(state.sign).not.toHaveBeenCalled();
  });
  it("replays exact saved references even after handover without another write",async()=>{
    current();state.tables.checkout_rooms[0].status="cleaning";state.tables.checkout_rooms[0].cleaner_id="assigned-cleaner";
    state.tables.checkout_defects.push(saved(pendingInput().defects[0]));
    expect(await prepareCheckoutPdfRoom(pendingInput())).toMatchObject({skipped:true,roomId:target,alreadySavedSourceIds:[...oldIds,pending]});
    expect(state.rpc).not.toHaveBeenCalled();
    expect(state.sign).not.toHaveBeenCalled();
  });
  it("blocks a pending append into a cleaning room or other batch", async()=>{
    current();state.tables.checkout_rooms[0].status="cleaning";
    expect(await prepareCheckoutPdfRoom(pendingInput())).toMatchObject({error:expect.stringContaining("pre-cleaning")});
    current();state.tables.checkout_rooms[0].batch_id="wrong";
    expect(await prepareCheckoutPdfRoom(pendingInput())).toMatchObject({error:expect.stringContaining("current-batch")});
    expect(state.sign).not.toHaveBeenCalled();
  });
});
