import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { CheckoutPdfBrowserResult } from "@/lib/checkout-pdf-browser";

const state = vi.hoisted(() => ({ read: vi.fn(), candidate: vi.fn(), prepare: vi.fn(), finish: vi.fn(), upload: vi.fn(), refresh: vi.fn(), exportPending: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: state.refresh }) }));
vi.mock("@/lib/checkout-pdf-browser", () => ({ readCheckoutPdf: state.read }));
vi.mock("@/lib/checkout-pdf-pending", () => ({ createCheckoutPendingPdf: state.exportPending }));
vi.mock("@/app/(dashboard)/admin/checkouts/pdf-actions", () => ({ prepareCheckoutPdfRoom: state.prepare, finishCheckoutPdfRoom: state.finish, getCheckoutPdfReinspectionCandidate: state.candidate }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ storage: { from: () => ({ uploadToSignedUrl: state.upload }) } }) }));
import { CheckoutPdfImport } from "./checkout-pdf-import";

function defect(sourceId = "DF-2026-0072", roomNo = "A103", photos = true, needsReview = false) {
  return {
    sourceId, inspectionId: "PM-2026-0033", originalItem: "Kebersihan Dinding", originalFinding: "Cat terkopek Dinding kulat",
    originalAction: "", sourceStatus: "Baru", description: "Wall moldy; wall paint peeling", title: `Wall moldy / paint peeling ${roomNo}`,
    reportedDate: "2026-11-04", pageNumber: 2, y: 25, needsReview,
    photos: photos ? [{ file: new File(["original evidence"], `${sourceId}.jpg`, { type: "image/jpeg" }), label: "before" as "before" | "after", sourcePage: 2 }] : [],
  };
}
function report(secondRoom = false): CheckoutPdfBrowserResult {
  return {
    sourceFileName: "UTMSPACE_First_5_Rooms.pdf", sourceSha256: "a".repeat(64), warnings: [], blockingErrors: [], skippedRooms: [],
    rooms: [
      { blockCode: "A" as const, roomNo: "A103", level: "1", defects: [defect()] },
      ...(secondRoom ? [{ blockCode: "A" as const, roomNo: "A104", level: "1", defects: [defect("DF-2026-0792", "A104", false)] }] : []),
    ],
  };
}
function choose() {
  fireEvent.change(screen.getByLabelText("UTMSPACE PDF report"), { target: { files: [new File(["PDF report"], "rooms.pdf", { type: "application/pdf" })] } });
}
function setRoomExpanded(roomNo: string, open: boolean) {
  const details = screen.getByText(`Block A · ${roomNo}`).closest("details")!;
  act(() => { details.open = open; fireEvent(details, new Event("toggle")); });
}
function largeReport(count: number): CheckoutPdfBrowserResult {
  return {
    ...report(),
    warnings: ["Source report note stays visible while rooms are collapsed."],
    rooms: Array.from({ length: count }, (_, index) => {
      const roomNo = `A${100 + index}`;
      return { blockCode: "A", roomNo, level: "1", defects: [defect(`DF-2026-${1000 + index}`, roomNo)] };
    }),
  };
}
async function preview(secondRoom = false) {
  state.read.mockResolvedValue(report(secondRoom));
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }, { id: 2, code: "B" }]} />);
  choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
}
beforeEach(() => {
  for (const mock of Object.values(state)) mock.mockReset();
  URL.createObjectURL = vi.fn(() => "blob:source-photo");
  URL.revokeObjectURL = vi.fn();
  state.prepare.mockImplementation(async input => ({ importId: "import-1", uploads: input.defects.flatMap((item: ReturnType<typeof defect>) => item.photos.map((_photo, photoIndex) => ({ path: `import/${item.sourceId}/${photoIndex}.jpg`, token: "signed-token", sourceId: item.sourceId, photoIndex }))) }));
  state.finish.mockImplementation(async input => ({ created: true, roomId: `room-${input.roomNo}` }));
  state.upload.mockResolvedValue({ error: null });
  state.candidate.mockResolvedValue({ candidate: null });
  state.exportPending.mockResolvedValue(new Blob(["%PDF-1.4"], { type: "application/pdf" }));
});

it("shows a review without creating any room or uploading any evidence", async () => {
  await preview();
  expect(screen.getByRole("textbox", { name: "Defect title DF-2026-0072" })).toHaveValue("Wall moldy / paint peeling A103");
  expect(screen.getByText("Cat terkopek Dinding kulat")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Open before photo/ })).toBeInTheDocument();
  expect(state.prepare).not.toHaveBeenCalled(); expect(state.finish).not.toHaveBeenCalled(); expect(state.upload).not.toHaveBeenCalled();
});

it.each([
  ["Ceiling dirty", "Ceiling moldy", "Kebersihan Siling"],
  ["Wall dirty", "Wall stain", "Kebersihan Dinding"],
])("shows the confirmed wording after finishing a %s edit and saves it with the original evidence", async (description, expected, originalItem) => {
  const source = report(); source.rooms[0].defects[0].originalItem = originalItem;
  source.rooms[0].defects[0].originalFinding = "Kotor";
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  const field = await screen.findByRole("textbox", { name: "English defect description DF-2026-0072" });
  fireEvent.change(field, { target: { value: description } }); fireEvent.blur(field);
  expect(field).toHaveValue(expected);
  expect(screen.getByRole("textbox", { name: "Defect title DF-2026-0072" })).toHaveValue(`${expected} A103`);
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  await waitFor(() => expect(state.finish).toHaveBeenCalledTimes(1));
  expect(state.prepare.mock.calls[0][0].defects[0]).toMatchObject({ description: expected, title: `${expected} A103`, originalItem, originalFinding: "Kotor" });
  expect(state.upload).toHaveBeenCalledTimes(1);
});

it("does not interrupt typing a compound finding or overwrite an explicit custom title", async () => {
  await preview();
  const field = screen.getByRole("textbox", { name: "English defect description DF-2026-0072" });
  fireEvent.change(field, { target: { value: "Wall dirty" } });
  expect(field).toHaveValue("Wall dirty");
  fireEvent.change(field, { target: { value: "Wall dirty and paint peeling" } }); fireEvent.blur(field);
  expect(field).toHaveValue("Wall dirty and paint peeling");
  const title = screen.getByRole("textbox", { name: "Defect title DF-2026-0072" });
  fireEvent.change(title, { target: { value: "Inspect above the bed A103" } });
  fireEvent.change(field, { target: { value: "Ceiling dirty" } }); fireEvent.blur(field);
  expect(field).toHaveValue("Ceiling moldy");
  expect(title).toHaveValue("Inspect above the bed A103");
});

it("canonicalizes an exact dirty edit on save even when no blur event ran", async () => {
  await preview();
  fireEvent.change(screen.getByRole("textbox", { name: "English defect description DF-2026-0072" }), { target: { value: "Wall dirty" } });
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  await waitFor(() => expect(state.finish).toHaveBeenCalledTimes(1));
  expect(state.prepare.mock.calls[0][0].defects[0]).toMatchObject({ description: "Wall stain", title: "Wall stain A103" });
  expect(state.finish.mock.calls[0][0].defects[0]).toMatchObject({ description: "Wall stain", title: "Wall stain A103" });
});

it("shows room-specific furniture ownership from the source item and keeps the import decision with Admin", async () => {
  const source = report();
  source.rooms = [
    { blockCode: "B", roomNo: "B317", defects: [{ ...defect(), originalItem: "Almari", originalFinding: "Rosak" }] },
    { blockCode: "B", roomNo: "B816", defects: [{ ...defect(), originalItem: "Almari", originalFinding: "Rosak" }] },
    { blockCode: "A", roomNo: "A103", defects: [{ ...defect(), originalItem: "Inventori: Rak Buku", originalFinding: "Pecah" }] },
    { blockCode: "A", roomNo: "A999", defects: [{ ...defect(), originalItem: "Kerusi", originalFinding: "Patah" }] },
  ];
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }, { id: 2, code: "B" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  for (const room of source.rooms.slice(1)) {
    const details = screen.getByText(`Block ${room.blockCode} · ${room.roomNo}`).closest("details")!;
    act(() => { details.open = true; fireEvent(details, new Event("toggle")); });
  }
  expect(screen.getByLabelText("Furniture ownership for Wardrobe in B317")).toHaveTextContent("Under UTM SPACE");
  expect(screen.getByLabelText("Furniture ownership for Wardrobe in B816")).toHaveTextContent("Under KLG");
  const mixed = screen.getByLabelText("Furniture ownership for Bookshelf in A103");
  expect(mixed).toHaveTextContent("KLG & UTM SPACE");
  expect(mixed).toHaveTextContent("KLG 1 · UTM SPACE 1");
  expect(screen.getByLabelText("Furniture ownership for Chair in A999")).toHaveTextContent("Ownership not recorded");
  for (const room of source.rooms) expect(screen.getByLabelText(`Include ${room.roomNo}`)).toBeChecked();
  expect(screen.getByRole("button", { name: "Create Defect Forms (4 rooms)" })).toBeEnabled();
  const utmArticle = screen.getByLabelText("Furniture ownership for Wardrobe in B317").closest("article")!;
  fireEvent.change(within(utmArticle).getByRole("textbox", { name: "English defect description DF-2026-0072" }), { target: { value: "Chair broken" } });
  expect(within(utmArticle).getByLabelText("Furniture ownership for Wardrobe in B317")).toHaveTextContent("Under UTM SPACE");
  fireEvent.click(screen.getByRole("button", { name: "Delete report DF-2026-0072 in B317" }));
  expect(screen.queryByLabelText("Furniture ownership for Wardrobe in B317")).toBeNull();
  expect(screen.getByLabelText("Furniture ownership for Wardrobe in B816")).toHaveTextContent("Under KLG");
  fireEvent.click(screen.getByRole("button", { name: "Undo delete report DF-2026-0072 in B317" }));
  expect(screen.getByLabelText("Furniture ownership for Wardrobe in B317")).toHaveTextContent("Under UTM SPACE");
  expect(state.prepare).not.toHaveBeenCalled(); expect(state.finish).not.toHaveBeenCalled(); expect(state.upload).not.toHaveBeenCalled();
});

it("keeps known UTM SPACE furniture repairs as source references without creating KLG work or losing their evidence", async () => {
  const source = report();
  source.rooms[0].defects[0] = { ...defect(), originalItem: "Almari", originalFinding: "Kulat", description: "Wardrobe moldy", title: "Wardrobe moldy A103" };
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  expect(screen.getByLabelText("UTM SPACE source reference DF-2026-0072 in A103")).toHaveTextContent("excluded from KLG Defect Forms");
  const totals = within(screen.getByLabelText("Selected report totals"));
  expect(totals.getByText("0")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Open before photo/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  await waitFor(() => expect(state.finish).toHaveBeenCalledOnce());
  expect(state.prepare.mock.calls[0][0].defects[0]).toMatchObject({ work_scope: "utmspace_reference", originalItem: "Almari", originalFinding: "Kulat", description: "Wardrobe moldy", ownership_snapshot: { status: "utmspace" } });
  expect(state.upload).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Room source references saved. No KLG maintenance defects were created.")).toBeVisible();
});

it("recomputes the reference decision from the approved cleaning description without guessing a different furniture owner", async () => {
  const source = report();
  source.rooms[0].defects[0] = { ...defect(), originalItem: "Almari", originalFinding: "Kulat", description: "Wardrobe moldy", title: "Wardrobe moldy A103" };
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByLabelText("UTM SPACE source reference DF-2026-0072 in A103");
  fireEvent.change(screen.getByRole("textbox", { name: "English defect description DF-2026-0072" }), { target: { value: "Wardrobe dirty" } });
  expect(screen.queryByLabelText("UTM SPACE source reference DF-2026-0072 in A103")).toBeNull();
  expect(screen.getByText("Cleaning Only · Assign Cleaner")).toBeVisible();
  expect(screen.getByLabelText("Furniture ownership for Wardrobe in A103")).toHaveTextContent("Under UTM SPACE");
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  await waitFor(() => expect(state.finish).toHaveBeenCalledOnce());
  expect(state.prepare.mock.calls[0][0].defects[0]).toMatchObject({ work_scope: "housekeeping", ownership_snapshot: { status: "utmspace" } });
});

it("shows missing ownership for an unlisted table without assigning furniture ownership to wall defects", async () => {
  const source = report();
  source.rooms[0].defects.push({ ...defect("DF-2026-0099"), originalItem: "Meja", originalFinding: "Rosak" });
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  expect(screen.getByLabelText("Furniture ownership for Table in A103")).toHaveTextContent("Ownership not recorded");
  expect(screen.queryByLabelText("Furniture ownership for Wall in A103")).toBeNull();
  expect(screen.getAllByLabelText(/Furniture ownership for/)).toHaveLength(1);
});

it("keeps cleaning-only findings and their evidence for direct cleaner assignment", async () => {
  const source = report();
  source.rooms[0].defects = [
    { ...defect(), originalItem: "Kipas", originalFinding: "KOTOR", description: "Fan dirty", title: "Fan dirty A103" },
    { ...defect("DF-2026-0099"), originalItem: "Tandas", originalFinding: "KOTOR", description: "WC DIRTY", title: "WC DIRTY A103" },
  ];
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  expect(screen.getByText("Cleaning Only · Assign Cleaner")).toBeVisible();
  expect(state.prepare).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  await waitFor(() => expect(state.finish).toHaveBeenCalledOnce());
  expect(state.prepare.mock.calls[0][0].defects.map((item: { description: string }) => item.description)).toEqual(["Fan dirty", "WC DIRTY"]);
  expect(state.upload).toHaveBeenCalledTimes(2);
  expect(screen.getByText("Defect Form created. Ready to assign a cleaner.")).toBeVisible();
});

it("offers cleaning only after every other defect is deliberately excluded, and Undo restores maintenance", async () => {
  const source = report();
  source.rooms[0].defects = [
    { ...defect(), description: "Floor dirty", title: "Floor dirty A103" },
    { ...defect("DF-2026-0099"), description: "Sink leaking", title: "Sink leaking A103" },
  ];
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  expect(screen.queryByText("Cleaning Only · Assign Cleaner")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Delete report DF-2026-0099 in A103" }));
  expect(screen.getByText("Cleaning Only · Assign Cleaner")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Undo delete report DF-2026-0099 in A103" }));
  expect(screen.queryByText("Cleaning Only · Assign Cleaner")).toBeNull();
  expect(state.finish).not.toHaveBeenCalled();
});

it.each([
  ["Almari", "Rak buku"],
  ["Kebersihan Dinding", "Almari"],
  ["Almari", "Kebersihan Dinding"],
])("does not infer one owner when conflicting source items disagree: %s / %s", async (originalItem, conflictingItem) => {
  const source = report();
  source.rooms[0].defects = [{ ...defect(), originalItem, conflictingDetails: [{
    originalItem: conflictingItem, originalFinding: "Rosak", sourceStatus: "Baru", pageNumber: 3, y: 10,
  }] }];
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  expect(screen.getByLabelText("Furniture ownership needs review in A103")).toHaveTextContent("Ownership needs review");
  expect(screen.queryByText("Under UTM SPACE")).toBeNull();
  expect(screen.queryByLabelText(/Furniture ownership for/)).toBeNull();
  expect(state.prepare).not.toHaveBeenCalled(); expect(state.finish).not.toHaveBeenCalled();
});

it("deletes one report and its evidence without excluding a reused DF number in another room", async () => {
  const source = report(true);
  source.rooms[0].defects.push(defect("DF-2026-0099"));
  source.rooms[0].defects[0].needsReview = true;
  source.rooms[0].defects[0].description = "";
  source.rooms[1].defects = [defect("DF-2026-0072", "A104")];
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  expect(screen.getByRole("button", { name: "Create Defect Forms (2 rooms)" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Delete report DF-2026-0072 in A103" }));
  const totals = within(screen.getByLabelText("Selected report totals"));
  expect(totals.getAllByText("2")).toHaveLength(3);
  expect(screen.queryByLabelText("Needs review: 1 defect in A103")).toBeNull();
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
  setRoomExpanded("A103", false); setRoomExpanded("A103", true);
  expect(screen.getByRole("button", { name: "Undo delete report DF-2026-0072 in A103" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (2 rooms)" }));
  await waitFor(() => expect(state.finish).toHaveBeenCalledTimes(2));
  expect(state.prepare.mock.calls[0][0].defects.map((item: { sourceId: string }) => item.sourceId)).toEqual(["DF-2026-0099"]);
  expect(state.prepare.mock.calls[1][0].defects[0].sourceId).toBe("DF-2026-0072");
  expect(state.upload.mock.calls.map(call => call[0])).toEqual(["import/DF-2026-0099/0.jpg", "import/DF-2026-0072/0.jpg"]);
  expect(state.finish.mock.calls[0][2]).toEqual([{ path: "import/DF-2026-0099/0.jpg", sourceId: "DF-2026-0099", photoIndex: 0 }]);
  expect(screen.getByRole("button", { name: "Undo delete report DF-2026-0072 in A103" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Delete report DF-2026-0099 in A103" })).toBeDisabled();
});

it("skips rooms with every report deleted, including Select all, and never creates an empty form", async () => {
  await preview(true);
  fireEvent.click(screen.getByRole("button", { name: "Delete report DF-2026-0072 in A103" }));
  expect(screen.getByLabelText("Include A103")).toBeDisabled();
  expect(screen.getByLabelText("Include A103")).not.toBeChecked();
  expect(screen.getByText(/All reports removed/)).toBeVisible();
  fireEvent.click(screen.getByLabelText("Select all rooms"));
  fireEvent.click(screen.getByLabelText("Select all rooms"));
  expect(screen.getByRole("button", { name: "Create Defect Forms (1 room)" })).toBeEnabled();
  setRoomExpanded("A104", true);
  fireEvent.click(screen.getByRole("button", { name: "Delete report DF-2026-0792 in A104" }));
  expect(screen.getByLabelText("Select all rooms")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Create Defect Forms (0 rooms)" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Undo delete report DF-2026-0792 in A104" }));
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  await waitFor(() => expect(state.finish).toHaveBeenCalledTimes(1));
  expect(state.prepare.mock.calls[0][0].roomNo).toBe("A104");
});

it("Undo restores English edits, confirmation and original evidence, and a new file resets deletions", async () => {
  const source = report(); source.rooms[0].defects[0].needsReview = true;
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  fireEvent.change(screen.getByRole("textbox", { name: "Defect title DF-2026-0072" }), { target: { value: "Checked title" } });
  fireEvent.click(screen.getByLabelText("Check and confirm the English wording for this item."));
  fireEvent.click(screen.getByRole("button", { name: "Delete report DF-2026-0072 in A103" }));
  fireEvent.click(screen.getByRole("button", { name: "Undo delete report DF-2026-0072 in A103" }));
  expect(screen.getByRole("textbox", { name: "Defect title DF-2026-0072" })).toHaveValue("Checked title");
  expect(screen.getByLabelText("Check and confirm the English wording for this item.")).toBeChecked();
  expect(screen.getByRole("button", { name: /Open before photo/ })).toBeVisible();
  expect(screen.getByRole("button", { name: "Create Defect Forms (1 room)" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Delete report DF-2026-0072 in A103" }));
  choose();
  expect(await screen.findByRole("button", { name: "Delete report DF-2026-0072 in A103" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: /Undo delete report/ })).toBeNull();
  expect(screen.getByRole("textbox", { name: "Defect title DF-2026-0072" })).toHaveValue(source.rooms[0].defects[0].title);
  expect(state.prepare).not.toHaveBeenCalled(); expect(state.finish).not.toHaveBeenCalled();
});

it("cannot bypass PDF completeness checks by deleting an item", async () => {
  const source = report();
  source.rooms[0].defects.push(defect("DF-2026-0099"));
  source.blockingErrors = ["A103 declares 3 defects but only 2 source details were found."];
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Delete report DF-2026-0072 in A103" }));
  expect(screen.getByRole("alert")).toHaveTextContent(source.blockingErrors[0]);
  expect(screen.getByRole("button", { name: "Create Defect Forms (1 room)" })).toBeDisabled();
  expect(state.prepare).not.toHaveBeenCalled();
});

it.each([52, 300])("accepts a %i MB source PDF into review without saving", async megabytes => {
  state.read.mockResolvedValue(report());
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />);
  expect(screen.getByText(/PDF up to 300 MB/)).toBeVisible();
  const file = new File(["PDF report"], "large-report.pdf", { type: "application/pdf" });
  Object.defineProperty(file, "size", { value: megabytes * 1024 * 1024 });
  fireEvent.change(screen.getByLabelText("UTMSPACE PDF report"), { target: { files: [file] } });
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  expect(state.read).toHaveBeenCalledWith(file, expect.any(Function), expect.any(AbortSignal));
  expect(state.prepare).not.toHaveBeenCalled(); expect(state.upload).not.toHaveBeenCalled(); expect(state.finish).not.toHaveBeenCalled();
});

it("rejects a source PDF one byte over 300 MB before reading or saving", async () => {
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />);
  const file = new File(["PDF report"], "too-large.pdf", { type: "application/pdf" });
  Object.defineProperty(file, "size", { value: 300 * 1024 * 1024 + 1 });
  fireEvent.change(screen.getByLabelText("UTMSPACE PDF report"), { target: { files: [file] } });
  expect(await screen.findByRole("alert")).toHaveTextContent("Choose a PDF report up to 300 MB.");
  expect(state.read).not.toHaveBeenCalled(); expect(state.prepare).not.toHaveBeenCalled(); expect(state.upload).not.toHaveBeenCalled(); expect(state.finish).not.toHaveBeenCalled();
});

it("replaces an unknown placeholder title when Kevin enters the description and saves both with the original source", async () => {
  const source = report();
  source.rooms[0] = { ...source.rooms[0], blockCode: "B", roomNo: "B510", defects: [{
    ...defect(), originalItem: "Kebersihan Siling", originalFinding: "bersihkan / semak", description: "",
    title: "English translation required B510", needsReview: true,
  }] };
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 2, code: "B" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  const description = screen.getByRole("textbox", { name: "English defect description DF-2026-0072" });
  fireEvent.change(description, { target: { value: "Ceiling moldy" } });
  expect(description).toHaveValue("Ceiling moldy");
  expect(screen.getByRole("textbox", { name: "Defect title DF-2026-0072" })).toHaveValue("Ceiling moldy B510");
  fireEvent.click(screen.getByLabelText("Check and confirm the English wording for this item."));
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  await waitFor(() => expect(state.finish).toHaveBeenCalledTimes(1));
  for (const action of [state.prepare, state.finish]) expect(action.mock.calls[0][0].defects[0]).toMatchObject({
    description: "Ceiling moldy", title: "Ceiling moldy B510", originalItem: "Kebersihan Siling", originalFinding: "bersihkan / semak",
  });
});

it("keeps generated titles following later description edits while preserving the exact editable wording", async () => {
  await preview();
  const description = screen.getByRole("textbox", { name: "English defect description DF-2026-0072" });
  fireEvent.change(description, { target: { value: "Wall stain" } });
  expect(screen.getByRole("textbox", { name: "Defect title DF-2026-0072" })).toHaveValue("Wall stain A103");
  fireEvent.change(description, { target: { value: "  Ceiling moldy\nwith water mark  " } });
  expect(description).toHaveValue("  Ceiling moldy\nwith water mark  ");
  expect(screen.getByRole("textbox", { name: "Defect title DF-2026-0072" })).toHaveValue("Ceiling moldy with water mark A103");
  fireEvent.change(description, { target: { value: "" } });
  expect(screen.getByRole("button", { name: "Create Defect Forms (1 room)" })).toBeDisabled();
  fireEvent.change(description, { target: { value: "Wall stain" } });
  expect(screen.getByRole("textbox", { name: "Defect title DF-2026-0072" })).toHaveValue("Wall stain A103");
});

it("preserves a custom title through description edits, collapse and Delete/Undo without affecting the same DF in another room", async () => {
  const source = report(true);
  source.rooms[1].defects[0].sourceId = "DF-2026-0072";
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  // Even a manually chosen title that resembles generated wording is deliberate.
  fireEvent.change(screen.getByRole("textbox", { name: "Defect title DF-2026-0072" }), { target: { value: "Ceiling moldy A103" } });
  fireEvent.change(screen.getByRole("textbox", { name: "English defect description DF-2026-0072" }), { target: { value: "Ceiling leaking" } });
  expect(screen.getByRole("textbox", { name: "Defect title DF-2026-0072" })).toHaveValue("Ceiling moldy A103");
  fireEvent.click(screen.getByRole("button", { name: "Delete report DF-2026-0072 in A103" }));
  setRoomExpanded("A103", false); setRoomExpanded("A104", true);
  fireEvent.change(screen.getByRole("textbox", { name: "English defect description DF-2026-0072" }), { target: { value: "Fan dirty" } });
  expect(screen.getByRole("textbox", { name: "Defect title DF-2026-0072" })).toHaveValue("Fan dirty A104");
  setRoomExpanded("A104", false); setRoomExpanded("A103", true);
  fireEvent.click(screen.getByRole("button", { name: "Undo delete report DF-2026-0072 in A103" }));
  expect(screen.getByRole("textbox", { name: "Defect title DF-2026-0072" })).toHaveValue("Ceiling moldy A103");
  expect(screen.getByRole("textbox", { name: "English defect description DF-2026-0072" })).toHaveValue("Ceiling leaking");
  fireEvent.change(screen.getByRole("textbox", { name: "English defect description DF-2026-0072" }), { target: { value: "Ceiling leaking near fan" } });
  expect(screen.getByRole("textbox", { name: "Defect title DF-2026-0072" })).toHaveValue("Ceiling moldy A103");
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (2 rooms)" }));
  await waitFor(() => expect(state.finish).toHaveBeenCalledTimes(2));
  expect(state.finish.mock.calls[0][0].defects[0]).toMatchObject({ title: "Ceiling moldy A103", description: "Ceiling leaking near fan" });
  expect(state.finish.mock.calls[1][0].defects[0]).toMatchObject({ title: "Fan dirty A104", description: "Fan dirty" });
});

it("lets a placeholder resume automatic titles and resets custom-title choices when another PDF is read", async () => {
  await preview();
  const title = () => screen.getByRole("textbox", { name: "Defect title DF-2026-0072" });
  const description = () => screen.getByRole("textbox", { name: "English defect description DF-2026-0072" });
  fireEvent.change(title(), { target: { value: "My specific title" } });
  fireEvent.change(title(), { target: { value: "English translation required A103" } });
  fireEvent.change(description(), { target: { value: "Wall stain" } });
  expect(title()).toHaveValue("Wall stain A103");
  fireEvent.change(title(), { target: { value: "Keep this custom title" } });
  choose();
  await waitFor(() => expect(title()).toHaveValue("Wall moldy / paint peeling A103"));
  fireEvent.change(description(), { target: { value: "Ceiling moldy" } });
  expect(title()).toHaveValue("Ceiling moldy A103");
});

it("sends edited English wording with unchanged Malay provenance and maps each uploaded photo to its defect", async () => {
  await preview();
  fireEvent.change(screen.getByRole("textbox", { name: "English defect description DF-2026-0072" }), { target: { value: "Wall moldy and paint peeling" } });
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  await waitFor(() => expect(state.finish).toHaveBeenCalledTimes(1));
  expect(state.prepare.mock.calls[0][0]).toMatchObject({ blockId: 1, roomNo: "A103", fileHash: "a".repeat(64), defects: [{ sourceId: "DF-2026-0072", originalFinding: "Cat terkopek Dinding kulat", description: "Wall moldy and paint peeling" }] });
  expect(state.finish.mock.calls[0][2]).toEqual([{ path: "import/DF-2026-0072/0.jpg", sourceId: "DF-2026-0072", photoIndex: 0 }]);
  expect(state.upload.mock.calls[0][2]).toBeInstanceOf(File);
  expect(await screen.findByText(/Defect Form created. Ready to assign/)).toBeInTheDocument();
});

it("keeps the form unsaved when a source photo fails and allows retry", async () => {
  await preview();
  fireEvent.change(screen.getByRole("textbox", { name: "English defect description DF-2026-0072" }), { target: { value: "Wall moldy and peeling paint - checked" } });
  state.upload.mockResolvedValueOnce({ error: { message: "Connection lost" } });
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Connection lost");
  expect(state.finish).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox", { name: "English defect description DF-2026-0072" })).toHaveValue("Wall moldy and peeling paint - checked");
  expect(screen.getByRole("button", { name: "Create Defect Forms (1 room)" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  await waitFor(() => expect(state.finish).toHaveBeenCalledTimes(1));
  expect(state.finish.mock.calls[0][0].defects[0].description).toBe("Wall moldy and peeling paint - checked");
});

it("retries only the remaining room after a partial import without replaying the saved room", async () => {
  await preview(true);
  state.finish.mockResolvedValueOnce({ created: true, roomId: "saved-A103" }).mockResolvedValueOnce({ error: "Batch busy. Please retry." }).mockResolvedValueOnce({ created: true, roomId: "saved-A104" });
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (2 rooms)" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("A104");
  expect(screen.getByRole("button", { name: "Create Defect Forms (1 room)" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  await waitFor(() => expect(state.finish).toHaveBeenCalledTimes(3));
  expect(state.prepare.mock.calls.map(call => call[0].roomNo)).toEqual(["A103", "A104", "A104"]);
  expect(state.refresh).toHaveBeenCalled();
});

it("requires confirmation for an uncertain translation and retains a missing-photo note", async () => {
  const source = report(); source.rooms[0].defects = [defect("DF-2026-0072", "A103", false, true)];
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  expect(screen.getByText("No photo included for this item in the PDF.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Create Defect Forms (1 room)" })).toBeDisabled();
  fireEvent.click(screen.getByLabelText("Check and confirm the English wording for this item."));
  expect(screen.getByRole("button", { name: "Create Defect Forms (1 room)" })).toBeEnabled();
});

it("shows the conflict reason and preserves conflicting original findings and pages when the wording is confirmed", async () => {
  const source = report();
  const item = source.rooms[0].defects[0];
  item.needsReview = true;
  item.reviewReason = "The PDF repeats this source ID with conflicting details; verify the original report.";
  item.conflictingDetails = [{ originalItem: "Kebersihan Dinding", originalFinding: "Cat masih terkopek", originalAction: "Semak semula", sourceStatus: "Belum Dibaiki", pageNumber: 7, y: 64 }];
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  expect(screen.getByText(item.reviewReason)).toBeVisible();
  expect(screen.getByText("Additional conflicting report entry · PDF page 7")).toBeInTheDocument();
  expect(screen.getByText("Cat masih terkopek")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Create Defect Forms (1 room)" })).toBeDisabled();
  fireEvent.click(screen.getByLabelText("Check and confirm the English wording for this item."));
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  await waitFor(() => expect(state.finish).toHaveBeenCalledTimes(1));
  expect(state.prepare.mock.calls[0][0].defects[0].conflictingDetails).toEqual(item.conflictingDetails);
  expect(state.finish.mock.calls[0][0].defects[0].conflictingDetails).toEqual(item.conflictingDetails);
});

it("never treats an After photo as completion and skips an existing room without uploading", async () => {
  const source = report(); source.rooms[0].defects[0].sourceStatus = "Belum Dibaiki"; source.rooms[0].defects[0].photos[0].label = "after";
  state.read.mockResolvedValue(source); state.prepare.mockResolvedValue({ skipped: true, roomId: "existing-room", reason: "Room already in the current batch." });
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  expect(screen.getByText("Source After photo")).toBeInTheDocument();
  expect(screen.getByText("Belum Dibaiki")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  await screen.findByText("Room already in the current batch.");
  expect(state.upload).not.toHaveBeenCalled(); expect(state.finish).not.toHaveBeenCalled();
});

it("keeps a source recheck photo labelled as recheck in the preview and import", async () => {
  const source = report(); source.rooms[0].defects[0].photos[0].label = "recheck";
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  expect(screen.getByText("Source recheck photo")).toBeInTheDocument();
  expect(screen.queryByText("Source After photo")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  await waitFor(() => expect(state.finish).toHaveBeenCalledTimes(1));
  expect(state.prepare.mock.calls[0][0].defects[0].photos[0].label).toBe("recheck");
});

it("ignores a completed read after the user cancels and releases preview image URLs", async () => {
  let finish!: (value: ReturnType<typeof report>) => void;
  state.read.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const rendered = render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await waitFor(() => expect(state.read).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole("button", { name: "Cancel reading" }));
  await act(async () => finish(report()));
  expect(screen.queryByText("UTMSPACE_First_5_Rooms.pdf")).toBeNull();
  state.read.mockResolvedValue(report()); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  rendered.unmount(); expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:source-photo");
});

it("shows an oversized-room limit before creating anything", async () => {
  const source = report();
  source.rooms[0].defects[0].photos = Array.from({ length: 21 }, (_, index) => ({
    file: new File([`photo ${index}`], `photo-${index}.jpg`, { type: "image/jpeg" }), label: "before" as const, sourcePage: 2,
  }));
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  expect(screen.getByText(/Each room supports up to 50 defects and 20 photos/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Create Defect Forms (1 room)" })).toBeDisabled();
  expect(state.prepare).not.toHaveBeenCalled();
});

it("validates every selected block before saving the first selected room", async () => {
  const source = report(true); source.rooms[1].blockCode = "B";
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (2 rooms)" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Block B is not available");
  expect(state.prepare).not.toHaveBeenCalled();
});

it.each([100, 200])("mounts only the first room's defect cards and source photos in a %i-room report while retaining all counts", async count => {
  state.read.mockResolvedValue(largeReport(count));
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  expect(screen.getAllByText(/^Block A · A\d+$/)).toHaveLength(count);
  expect(screen.getAllByRole("textbox")).toHaveLength(2);
  expect(screen.getAllByRole("img")).toHaveLength(1);
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  expect(within(screen.getByLabelText("Selected report totals")).getAllByText(String(count))).toHaveLength(3);
  expect(screen.getByText("Source report note stays visible while rooms are collapsed.")).toBeVisible();
  expect(screen.getByRole("button", { name: `Create Defect Forms (${count} rooms)` })).toBeEnabled();
  setRoomExpanded("A101", true);
  await screen.findByRole("textbox", { name: "Defect title DF-2026-1001" });
  expect(screen.getAllByRole("textbox")).toHaveLength(4);
  expect(URL.createObjectURL).toHaveBeenCalledTimes(2);
  setRoomExpanded("A101", false);
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "Defect title DF-2026-1001" })).toBeNull());
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
  setRoomExpanded("A100", false);
  await waitFor(() => expect(screen.queryAllByRole("textbox")).toHaveLength(0));
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
});

it("retains English edits and review confirmation when a room is collapsed, reopened and saved", async () => {
  const source = largeReport(2);
  source.rooms[0].defects[0].needsReview = true;
  source.rooms[1].defects[0].needsReview = true;
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  expect(screen.getByLabelText("Needs review: 1 defect in A100")).toBeVisible();
  expect(screen.getByLabelText("Needs review: 1 defect in A101")).toBeVisible();
  fireEvent.change(screen.getByRole("textbox", { name: "Defect title DF-2026-1000" }), { target: { value: "Wall moldy A100 - checked" } });
  fireEvent.change(screen.getByRole("textbox", { name: "English defect description DF-2026-1000" }), { target: { value: "Wall moldy and paint peeling - checked" } });
  fireEvent.click(screen.getByLabelText("Check and confirm the English wording for this item."));
  expect(screen.queryByLabelText("Needs review: 1 defect in A100")).toBeNull();
  setRoomExpanded("A100", false);
  await waitFor(() => expect(screen.queryAllByRole("textbox")).toHaveLength(0));
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
  setRoomExpanded("A101", true);
  await screen.findByRole("textbox", { name: "Defect title DF-2026-1001" });
  fireEvent.click(screen.getByLabelText("Check and confirm the English wording for this item."));
  setRoomExpanded("A100", true);
  expect(await screen.findByRole("textbox", { name: "Defect title DF-2026-1000" })).toHaveValue("Wall moldy A100 - checked");
  expect(screen.getByRole("textbox", { name: "English defect description DF-2026-1000" })).toHaveValue("Wall moldy and paint peeling - checked");
  expect(screen.getAllByLabelText("Check and confirm the English wording for this item.").every(element => (element as HTMLInputElement).checked)).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (2 rooms)" }));
  await waitFor(() => expect(state.finish).toHaveBeenCalledTimes(2));
  expect(state.prepare.mock.calls[0][0].defects[0]).toMatchObject({ title: "Wall moldy A100 - checked", description: "Wall moldy and paint peeling - checked" });
  setRoomExpanded("A100", false); setRoomExpanded("A100", true);
  expect(await screen.findByRole("textbox", { name: "Defect title DF-2026-1000" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Create Defect Forms (0 rooms)" })).toBeDisabled();
});

it("blocks creation for a partial diagnostic result containing source accuracy errors", async () => {
  const source = report();
  source.blockingErrors = ["A103 declares 6 defects but only 5 source details were found."];
  source.warnings = ["Original report note remains visible."];
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  const warning = await screen.findByRole("alert");
  expect(warning).toHaveTextContent("This PDF cannot be imported.");
  expect(warning).toHaveTextContent(source.blockingErrors[0]);
  expect(screen.getByText(source.warnings[0])).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Defect title DF-2026-0072" })).toBeInTheDocument();
  const create = screen.getByRole("button", { name: "Create Defect Forms (1 room)" });
  expect(create).toBeDisabled(); fireEvent.click(create);
  expect(state.prepare).not.toHaveBeenCalled(); expect(state.upload).not.toHaveBeenCalled(); expect(state.finish).not.toHaveBeenCalled();
});

it("fails closed when the report result has no source-validation outcome", async () => {
  const { blockingErrors: _blockingErrors, ...unchecked } = report();
  state.read.mockResolvedValue(unchecked);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  expect(await screen.findByRole("alert")).toHaveTextContent("The PDF check could not be confirmed.");
  expect(screen.getByRole("button", { name: "Create Defect Forms (1 room)" })).toBeDisabled();
  expect(state.prepare).not.toHaveBeenCalled();
});

it.each(["sourceId", "reportedDate", "originalFinding"] as const)("validates %s in a later room before preparing any earlier room", async field => {
  const source = report(true);
  source.rooms[1].defects[0][field] = field === "originalFinding" ? "" : "invalid source value";
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  fireEvent.change(screen.getByRole("textbox", { name: "English defect description DF-2026-0072" }), { target: { value: "Wall moldy - checked" } });
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (2 rooms)" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("A104");
  expect(screen.getByRole("textbox", { name: "English defect description DF-2026-0072" })).toHaveValue("Wall moldy - checked");
  expect(state.prepare).not.toHaveBeenCalled(); expect(state.upload).not.toHaveBeenCalled(); expect(state.finish).not.toHaveBeenCalled();
});

it("shows completed upload counts and waits for the last upload before the save stage", async () => {
  const source = report();
  source.rooms[0].defects[0].photos.push({ file: new File(["after"], "after.jpg", { type: "image/jpeg" }), label: "after", sourcePage: 2 });
  let finishUpload!: (result: { error: null }) => void;
  let finishSave!: (result: { created: boolean; roomId: string }) => void;
  state.read.mockResolvedValue(source);
  state.upload.mockImplementation((path: string) => path.endsWith("/1.jpg") ? new Promise(resolve => { finishUpload = resolve; }) : Promise.resolve({ error: null }));
  state.finish.mockImplementation(() => new Promise(resolve => { finishSave = resolve; }));
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText("UTMSPACE_First_5_Rooms.pdf");
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  await screen.findByText("Uploading A103 photos: 1 of 2 · room 1 of 1 remaining…");
  expect(screen.getByRole("button", { name: "Delete report DF-2026-0072 in A103" })).toBeDisabled();
  expect(state.finish).not.toHaveBeenCalled();
  await act(async () => finishUpload({ error: null }));
  await screen.findByText("Saving A103 with its defect photos · room 1 of 1 remaining…");
  expect(screen.getByRole("button", { name: "Creating Defect Forms…" })).toBeDisabled();
  await act(async () => finishSave({ created: true, roomId: "room-A103" }));
  await screen.findByText(/Defect Form created. Ready to assign/);
});


it("requires explicit confirmation before importing a room whose source filename differs from the PDF header", async () => {
  const source = report();
  source.sourceFileName = "Sistem Pemeriksaan Bilik B512.pdf";
  source.sourceRoomMismatch = { filenameRoom: "B512", pdfRoom: "B511" };
  source.rooms = [{ blockCode: "B", roomNo: "B511", level: "5", defects: [
    { ...defect("PM-2026-0370-ITEM-3", "B511"), inspectionId: "PM-2026-0370", originalItem: "Kebersihan Siling", originalFinding: "siling berair", sourceStatus: "Not OK", description: "Ceiling water seepage", title: "Ceiling water seepage B511" },
  ] }];
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 2, code: "B" }]} />);
  choose();
  const create = await screen.findByRole("button", { name: "Create Defect Forms (1 room)" });
  expect(create).toBeDisabled();
  expect(state.prepare).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Confirm the source room is B511."));
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
  await waitFor(() => expect(state.finish).toHaveBeenCalledOnce());
  expect(state.prepare.mock.calls[0][0].roomNo).toBe("B511");
  expect(state.finish.mock.calls[0][0].defects[0].sourceId).toBe("PM-2026-0370-ITEM-3");
});

it("explicitly confirms a ready room's reinspection using the candidate's exact identity and prior ready timestamp", async () => {
  const source = report();
  source.rooms = [{ blockCode: "B", roomNo: "B108", level: "1", defects: [
    { ...defect("PM-2026-9999-ITEM-2", "B108"), inspectionId: "PM-2026-9999", sourceStatus: "Not OK", reportedDate: "2026-12-14" },
  ] }];
  const candidate = { roomId: "12345678-1234-4234-9234-123456789abc", readyAt: "2026-12-07T03:00:00+00:00", referenceNo: "KLGCR-COR-TEST1234" };
  state.candidate.mockResolvedValue(candidate);
  state.finish.mockResolvedValue({ created: true, reopened: true, roomId: candidate.roomId });
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 2, code: "B" }]} />); choose();
  const confirm = await screen.findByLabelText("Reopen B108 for this new inspection.");
  const create = screen.getByRole("button", { name: "Create Defect Forms (1 room)" });
  expect(create).toBeDisabled();
  expect(state.prepare).not.toHaveBeenCalled();
  expect(state.candidate.mock.calls[0][0]).not.toHaveProperty("reinspectRoomId");
  fireEvent.click(confirm);
  expect(create).toBeEnabled();
  fireEvent.click(create);
  await waitFor(() => expect(state.finish).toHaveBeenCalledOnce());
  for (const fn of [state.prepare, state.finish]) {
    expect(fn.mock.calls[0][0]).toMatchObject({ roomNo: "B108", reinspectRoomId: candidate.roomId, reinspectReadyAt: candidate.readyAt });
  }
  expect(await screen.findByText("Room reopened for the new inspection. Previous records retained; new work is ready for assignment.", {exact:false})).toBeVisible();
});

it("keeps review-only source diagnostics visible and does not let English confirmation import them", async () => {
  const source = report();
  source.rooms[0].defects = [
    { ...defect("PM-2026-0405-ITEM-2"), inspectionId:"PM-2026-0405", sourceStatus:"Not OK" },
    { ...defect("PM-2026-0405-NOTE-1", "A103", false, true), inspectionId:"PM-2026-0405", sourceStatus:"Catatan",
      originalItem:"Tingkap",originalFinding:"Holder tingkap tiada",description:"Window holder missing",title:"Window holder missing A103",
      importBlockReason:"Source responsibility requires review." },
  ];
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id:1, code:"A" }]} />); choose();
  const create=await screen.findByRole("button",{name:"Create Defect Forms (1 room)"});
  const blocked=screen.getByLabelText("Defect title PM-2026-0405-NOTE-1").closest("article")!;
  expect(within(blocked).getByText("Review only — not importable.")).toBeVisible();
  expect(create).toBeDisabled();
  fireEvent.change(within(blocked).getByLabelText("English defect description PM-2026-0405-NOTE-1"),{target:{value:"Window holder damaged"}});
  fireEvent.click(within(blocked).getByLabelText("Check and confirm the English wording for this item."));
  expect(create).toBeDisabled();
  expect(state.prepare).not.toHaveBeenCalled();
  fireEvent.click(within(blocked).getByRole("button",{name:"Delete report PM-2026-0405-NOTE-1 in A103"}));
  await waitFor(()=>expect(create).toBeEnabled());
  fireEvent.click(create);
  await waitFor(()=>expect(state.finish).toHaveBeenCalledOnce());
  expect(state.finish.mock.calls[0][0].defects.map((item:{sourceId:string})=>item.sourceId)).toEqual(["PM-2026-0405-ITEM-2"]);
});

it("does not reopen a Ready room using a partially selected PM inspection", async () => {
  const source=report();
  source.rooms[0].defects = [2,3].map(ordinal=>({...defect(`PM-2026-0405-ITEM-${ordinal}`, "A103",false),
    inspectionId:"PM-2026-0405",sourceStatus:"Not OK"}));
  state.read.mockResolvedValue(source);
  state.candidate.mockResolvedValue({roomId:"12345678-1234-4234-9234-123456789abc",readyAt:"2026-12-07T03:00:00+00:00",referenceNo:"REF-1234"});
  render(<CheckoutPdfImport blocks={[{id:1,code:"A"}]}/>); choose();
  const confirm=await screen.findByLabelText("Reopen A103 for this new inspection.");
  fireEvent.click(confirm);
  const create=screen.getByRole("button",{name:"Create Defect Forms (1 room)"});
  await waitFor(()=>expect(create).toBeEnabled());
  fireEvent.click(screen.getByRole("button",{name:"Delete report PM-2026-0405-ITEM-3 in A103"}));
  expect(create).toBeDisabled();
  expect(state.prepare).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Undo delete report PM-2026-0405-ITEM-3 in A103"}));
  expect(create).toBeEnabled();
});

it("checks combined PM existing-room records in bounded batches before enabling a save", async () => {
  const source=largeReport(9);
  source.rooms=source.rooms.map((room,index)=>({...room,defects:[{...room.defects[0],sourceId:`PM-2026-${4000+index}-ITEM-1`,inspectionId:`PM-2026-${4000+index}`,sourceStatus:"Not OK"}]}));
  state.read.mockResolvedValue(source);
  let inFlight=0, peak=0;
  state.candidate.mockImplementation(async()=>{
    peak=Math.max(peak,++inFlight);
    await new Promise(resolve=>setTimeout(resolve,10));
    inFlight--;
    return {candidate:null};
  });
  render(<CheckoutPdfImport blocks={[{id:1,code:"A"}]}/>); choose();
  const create=await screen.findByRole("button",{name:"Create Defect Forms (9 rooms)"});
  await waitFor(()=>expect(create).toBeEnabled());
  expect(state.candidate).toHaveBeenCalledTimes(9);
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(4);
  expect(state.prepare).not.toHaveBeenCalled();
});

it("automatically identifies whole pending rooms and partial findings, downloading only unsaved rooms from the exact source file", async () => {
  const source = report(true);
  source.rooms[0].defects.push(defect("DF-2026-0099", "A103", false));
  source.roomPages = { "A:A103": [1, 2], "A:A104": [3, 4] };
  state.read.mockResolvedValue(source);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText(source.sourceFileName);
  fireEvent.click(screen.getByRole("button", { name: "Delete report DF-2026-0099 in A103" }));
  setRoomExpanded("A104", true);
  fireEvent.click(screen.getByLabelText("Include A104"));
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  const summary = await screen.findByRole("region", { name: "Import results · Verification" });
  expect(within(summary).getByText("Rooms needing review").parentElement).toHaveTextContent("2");
  expect(within(summary).getByLabelText("Rooms not imported")).toHaveTextContent("1");
  expect(within(summary).getByLabelText("Partially imported rooms")).toHaveTextContent("1");
  expect(within(summary).getByLabelText("Rooms not imported list")).toHaveTextContent("A104");
  expect(within(summary).getByLabelText("Partially imported rooms list")).toHaveTextContent("DF-2026-0099");
  expect(within(summary).getByLabelText("Partially imported rooms list")).toHaveTextContent("A103");
  expect(state.finish).toHaveBeenCalledTimes(1);
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function(this: HTMLAnchorElement) {
    expect(this.download).toBe("rooms_Pending_Rooms.pdf");
  });
  try {
    fireEvent.click(within(summary).getByRole("button", { name: "Download pending rooms PDF (1 room)" }));
    await waitFor(() => expect(download).toHaveBeenCalledOnce());
    expect(state.exportPending).toHaveBeenCalledWith(state.read.mock.calls[0][0], source.roomPages, ["A:A104"]);
    expect(state.finish).toHaveBeenCalledTimes(1);
    expect(state.upload).toHaveBeenCalledTimes(1);
  } finally { download.mockRestore(); }
});

it("reports zero rooms needing review after all source findings save and offers no pending PDF", async () => {
  await preview(true);
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (2 rooms)" }));
  const summary = await screen.findByRole("region", { name: "Import results · Verification" });
  expect(within(summary).getByText("Rooms needing review").parentElement).toHaveTextContent("0");
  expect(within(summary).getByText(/2 fully verified for import/)).toBeVisible();
  expect(within(summary).queryByRole("button", { name: /Download pending rooms PDF/ })).toBeNull();
  expect(state.exportPending).not.toHaveBeenCalled();
});

it("uses the original-report review fallback when room pages cannot be safely isolated", async () => {
  await preview(true);
  setRoomExpanded("A104", true);
  fireEvent.click(screen.getByLabelText("Include A104"));
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  const summary = await screen.findByRole("region", { name: "Import results · Verification" });
  expect(within(summary).getByRole("button", { name: "Download original report (review only)" })).toBeVisible();
  expect(within(summary).getByText(/safe room-only PDF cannot be isolated or verified for A104/)).toBeVisible();
  expect(within(summary).queryByRole("button", { name: /Download pending rooms PDF/ })).toBeNull();
  expect(state.exportPending).not.toHaveBeenCalled();
});

it("keeps an uncertain finish result pending for review but does not offer it as a safe uploadable subset", async () => {
  const source = report(true);
  source.roomPages = { "A:A103": [1], "A:A104": [2] };
  state.read.mockResolvedValue(source);
  state.finish.mockResolvedValueOnce({ created: true, roomId: "saved-A103" }).mockRejectedValueOnce(new Error("Response lost after save")).mockResolvedValueOnce({ created: true, roomId: "saved-A104" });
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText(source.sourceFileName);
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (2 rooms)" }));
  const summary = await screen.findByRole("region", { name: "Import results · Verification" });
  expect(within(summary).getByLabelText("Rooms not imported list")).toHaveTextContent("A104");
  expect(within(summary).getByLabelText("Rooms not imported list")).toHaveTextContent("Response lost after save");
  expect(within(summary).queryByRole("button", { name: /Download pending rooms PDF/ })).toBeNull();
  expect(within(summary).getByRole("button", { name: "Download original report (review only)" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  await waitFor(() => expect(screen.getByText(/2 fully verified for import/)).toBeVisible());
  expect(state.prepare.mock.calls.map(call => call[0].roomNo)).toEqual(["A103", "A104", "A104"]);
  expect(screen.queryByRole("button", { name: /Download original report/ })).toBeNull();
});

it("warns before replacing an unresolved verification preview and retains it if cancelled", async () => {
  await preview(true);
  setRoomExpanded("A104", true);
  fireEvent.click(screen.getByLabelText("Include A104"));
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  const summary = await screen.findByRole("region", { name: "Import results · Verification" });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const chooser = vi.spyOn(HTMLInputElement.prototype, "click");
  try {
    fireEvent.click(screen.getByRole("button", { name: "Upload PDF" }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(chooser).not.toHaveBeenCalled();
    expect(summary).toBeVisible();
    expect(state.read).toHaveBeenCalledTimes(1);
  } finally { confirm.mockRestore(); chooser.mockRestore(); }
});

it("keeps the verification list and original-review option if the local PDF export fails", async () => {
  const source = report(true);
  source.roomPages = { "A:A104": [3, 4] };
  state.read.mockResolvedValue(source);
  state.exportPending.mockRejectedValueOnce(new Error("PDF copy failed"));
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText(source.sourceFileName);
  setRoomExpanded("A104", true);
  fireEvent.click(screen.getByLabelText("Include A104"));
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  const summary = await screen.findByRole("region", { name: "Import results · Verification" });
  fireEvent.click(within(summary).getByRole("button", { name: "Download pending rooms PDF (1 room)" }));
  expect(await within(summary).findByText(/Pending PDF could not be prepared: PDF copy failed/)).toBeVisible();
  expect(within(summary).getByRole("button", { name: "Download original report (review only)" })).toBeVisible();
  expect(within(summary).getByLabelText("Rooms not imported list")).toHaveTextContent("A104");
  expect(state.finish).toHaveBeenCalledTimes(1);
});

it("does not start a pending PDF download if the user leaves before local export finishes", async () => {
  const source = report(true);
  source.roomPages = { "A:A104": [2] };
  let resolveExport!: (value: Blob) => void;
  state.exportPending.mockImplementation(() => new Promise<Blob>(resolve => { resolveExport = resolve; }));
  state.read.mockResolvedValue(source);
  const rendered = render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />); choose();
  await screen.findByText(source.sourceFileName);
  setRoomExpanded("A104", true);
  fireEvent.click(screen.getByLabelText("Include A104"));
  fireEvent.click(screen.getByRole("button", { name: "Create Defect Forms (1 room)" }));
  const summary = await screen.findByRole("region", { name: "Import results · Verification" });
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click");
  try {
    fireEvent.click(within(summary).getByRole("button", { name: "Download pending rooms PDF (1 room)" }));
    await waitFor(() => expect(state.exportPending).toHaveBeenCalledOnce());
    rendered.unmount();
    await act(async () => resolveExport(new Blob(["%PDF-1.4"], { type: "application/pdf" })));
    expect(download).not.toHaveBeenCalled();
  } finally { download.mockRestore(); }
});


function approvedAppendReport(): CheckoutPdfBrowserResult {
  const source = report();
  source.rooms = [{ blockCode: "A", roomNo: "A714", defects: [
    {
      ...defect("PM-2026-0437-ITEM-1", "A714", true, true),
      inspectionId: "PM-2026-0437", sourceStatus: "Not OK", reportedDate: "2026-12-15",
    },
    {
      ...defect("PM-2026-0437-ITEM-24", "A714", true, true),
      inspectionId: "PM-2026-0437", sourceStatus: "Not OK", reportedDate: "2026-12-15",
      originalItem: "Rak Buku", originalFinding: "Kotor", originalAction: "Tanggungjawab (PM): UTMSPACE",
      pmSourceResponsibility: "UTMSPACE", description: "Bookshelf dirty", title: "Bookshelf dirty A714",
      pmCorrectionReference: { sourceId: "DF-2026-1647", reportedDate: "2026-12-15", sourceStatus: "Baru", pageNumber: 3, y: 40 },
      conflictingDetails: [{
        originalItem: "Rak Buku", originalFinding: "Kotor", originalAction: "Source DF: DF-2026-1647 · Baru",
        sourceStatus: "Baru", pageNumber: 3, y: 40,
      }],
    },
  ] }];
  return source;
}
const priorAppendId = "PM-2026-0437-ITEM-1";
const outstandingAppendId = "PM-2026-0437-ITEM-24";
const appendRoomId = "12345678-1234-4234-9234-123456789abc";
const appendCandidateResult = { appendRoomId, alreadySavedSourceIds: [priorAppendId] };

async function previewAppend() {
  state.read.mockResolvedValue(approvedAppendReport());
  state.candidate.mockResolvedValue(appendCandidateResult);
  render(<CheckoutPdfImport blocks={[{ id: 1, code: "A" }]} />);
  choose();
  await screen.findByText("Append confirmed outstanding findings · Existing room");
  return screen.getByRole("button", { name: "Create Defect Forms (1 room)" });
}

it("shows server-confirmed existing sources separately, confirms only the outstanding wording, and uploads only its original evidence", async () => {
  state.finish.mockResolvedValue({
    created: true, appended: true, roomId: appendRoomId, alreadySavedSourceIds: [priorAppendId, outstandingAppendId],
  });
  const create = await previewAppend();
  expect(screen.getByText("Previously saved source · Retained")).toBeVisible();
  expect(screen.getByText("Confirmed source-specific routing:")).toBeVisible();
  expect(screen.queryByRole("button", { name: `Delete report ${priorAppendId} in A714` })).toBeNull();
  expect(screen.queryByLabelText(`English defect description ${priorAppendId}`)).toBeNull();
  expect(screen.queryByText("Cleaning Only · Assign Cleaner")).toBeNull();
  expect(screen.queryByText(/Reopen A714 for this new inspection/)).toBeNull();
  expect(create).toBeDisabled();
  expect(state.candidate.mock.calls[0][0].defects.map((item: {sourceId:string})=>item.sourceId)).toEqual([priorAppendId,outstandingAppendId]);
  fireEvent.click(screen.getByLabelText("Check and confirm the English wording for this item."));
  expect(create).toBeEnabled();
  fireEvent.click(create);
  await waitFor(()=>expect(state.finish).toHaveBeenCalledOnce());
  expect(state.prepare.mock.calls[0][0].defects).toEqual([expect.objectContaining({sourceId:outstandingAppendId, work_scope:"housekeeping", originalFinding:"Kotor", pmSourceResponsibility:"UTMSPACE"})]);
  expect(state.prepare.mock.calls[0][0]).not.toHaveProperty("appendRoomId");
  expect(state.prepare.mock.calls[0][0]).not.toHaveProperty("reinspectRoomId");
  expect(state.upload).toHaveBeenCalledTimes(1);
  expect(state.finish.mock.calls[0][2]).toEqual([{path:`import/${outstandingAppendId}/0.jpg`,sourceId:outstandingAppendId,photoIndex:0}]);
  const metrics=await screen.findByLabelText("Import verification totals");
  expect(within(metrics).getByLabelText("Appended existing rooms")).toHaveTextContent("1Appended");
  expect(within(metrics).getByLabelText("New rooms")).toHaveTextContent("0Created");
  expect(within(metrics).getByLabelText("Partially imported rooms")).toHaveTextContent("0Partially imported");
  expect(screen.getByText("1 rooms in this report · 1 fully verified for import")).toBeVisible();
  expect(screen.getByText(/Prior work and assignments retained; cleaner handover/)).toBeVisible();
});

it("keeps a known partial source unresolved if the server does not reconfirm the prior references, then retries only the outstanding item", async () => {
  state.finish.mockResolvedValue({created:true, appended:true, roomId:appendRoomId});
  const create=await previewAppend();
  fireEvent.click(screen.getByLabelText("Check and confirm the English wording for this item."));
  fireEvent.click(create);
  expect(await screen.findByRole("alert")).toHaveTextContent(/The retained source records could not be verified after this append/);
  const partial=screen.getByLabelText("Partially imported rooms list");
  expect(within(partial).getByText(outstandingAppendId,{exact:false})).toBeVisible();
  expect(within(partial).queryByText(priorAppendId,{exact:false})).toBeNull();
  expect(screen.queryByRole("button",{name:/Download pending rooms PDF/})).toBeNull();
  expect(screen.getByRole("button",{name:/Download original report/})).toBeEnabled();
  expect(state.upload).toHaveBeenCalledTimes(1);
  state.prepare.mockResolvedValueOnce({skipped:true,roomId:appendRoomId,reason:"These UTMSPACE defects were already imported; the existing record was retained.",alreadySavedSourceIds:[priorAppendId,outstandingAppendId]});
  fireEvent.click(create);
  await screen.findByText("1 rooms in this report · 1 fully verified for import");
  expect(state.finish).toHaveBeenCalledTimes(1);
  expect(state.upload).toHaveBeenCalledTimes(1);
});

it("fails closed on a prior-source candidate not contained in the original preview", async () => {
  state.read.mockResolvedValue(approvedAppendReport());
  state.candidate.mockResolvedValue({appendRoomId,alreadySavedSourceIds:["PM-2026-0001-ITEM-1"]});
  render(<CheckoutPdfImport blocks={[{id:1,code:"A"}]}/>); choose();
  await screen.findByText(/The existing source reconciliation could not be confirmed/);
  expect(screen.getByRole("button",{name:"Create Defect Forms (1 room)"})).toBeDisabled();
  expect(screen.queryByText("Previously saved source · Retained")).toBeNull();
  expect(state.prepare).not.toHaveBeenCalled();
});
