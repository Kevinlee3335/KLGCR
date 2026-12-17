import { describe, expect, it } from "vitest";
import { parseCheckoutPdfDetailHeading, parseCheckoutPdfPages, translateCheckoutPdfFinding, type CheckoutPdfPage } from "./checkout-pdf-parser";

function page(pageNumber: number, texts: string[]): CheckoutPdfPage {
  return { pageNumber, width: 595, height: 842, lines: texts.map((text, index) => ({ text, x: 24, y: 800 - index * 18 })) };
}
function detail(id: string, room: string, item: string, finding: string, rest: string[] = []) {
  return [`${id} — Blok ${room[0]} / Aras ${room[1]} / ${room} — ${item}`, `Penemuan: ${finding}`, ...rest, "Status: Baru", "Log kemaskini:"];
}
function completeRoom(room: string, ids: string[], expectedCount = ids.length): string[] {
  return [
    "REKOD KEROSAKAN BILIK", "SEKSYEN FASILITI",
    `Bilik ${room} Blok / Aras Blok ${room[0]} / Aras ${room[1]}`,
    `Kerosakan ${expectedCount} (${expectedCount} belum selesai) Susunan Bilik 1 daripada 75`,
    ...ids.flatMap((id, index) => [`${index + 1} ${id} 04/11/2026 Kipas Tinggi K-Hotel 09/11/2026 - Baru`, "PM-2026-0010 Kotor"]),
    "BUTIRAN & BUKTI PEMBAIKAN",
    ...ids.flatMap(id => detail(id, room, "Kipas", "Kotor")),
    "Disediakan oleh Disemak oleh Disahkan oleh (Pengurusan)",
  ];
}

describe("UTMSPACE detail-report parsing", () => {
  it("ignores summary tables, preserves all first-five-room source defects and links their coordinates", () => {
    const sections: [string, string, string, string, string?][] = [
      ["0071", "A103", "Kebersihan Lantai", "Kotor"],
      ["0072", "A103", "Kebersihan Dinding", "Cat terkopek Dinding kulat"],
      ["0073", "A103", "Bau Pengudaraan", "Bilik berbau"],
      ["0074", "A103", "Tandas", "Kotor"],
      ["0075", "A103", "Shower", "Bocor"],
      ["0076", "A103", "Almari", "Kulat"],
      ["0791", "A104", "Kebersihan Lantai", "Kotor"],
      ["0792", "A104", "Kebersihan Dinding", "Kotor kulat"],
      ["0793", "A104", "Tandas", "Kotor"],
      ["0794", "A104", "Sinki", "Loose"],
      ["0059", "A107", "Kebersihan Dinding", "Kulat"],
      ["0060", "A107", "Kebersihan Siling", "Kulat"],
      ["0061", "A107", "Bau Pengudaraan", "Bilik berbau"],
      ["0062", "A107", "Kipas", "Kotor"],
      ["0063", "A107", "Pintu", "Kulat"],
      ["0064", "A107", "Tandas", "Kotor"],
      ["0065", "A107", "Paip Air", "Hose tidak dalam keadaan sepatutnya"],
      ["0066", "A107", "Meja", "Kotor"],
      ["0069", "A107", "Inventori: Almari pakaian", "Almari pakaian: dijangka 2, ada 1 (kurang 1)", "Ganti / bekalkan 1 unit"],
      ["0321", "A207", "Kebersihan Dinding", "Terkopek", "Cat masih terkopek"],
      ["0285", "A208", "Inventori: Almari pakaian", "Almari pakaian: dijangka 2, ada 0 (kurang 2)", "Ganti / bekalkan 2 unit"],
    ];
    const pages = [page(1, ["RINGKASAN MENGIKUT BILIK", "1 Blok A 1 A103 6 6", "2 Blok A 1 A104 4 4"])];
    for (const [index, [id, room, item, finding, action]] of sections.entries()) {
      pages.push(page(index + 4, [
        `1 DF-2026-${id} 04/11/2026 ${item} Tinggi K-Hotel 09/11/2026 - Baru`,
        "PM-2026-0033 finding text in the summary",
        "BUTIRAN & BUKTI PEMBAIKAN",
        ...detail(`DF-2026-${id}`, room, item, finding, action ? [`Tindakan: ${action}`] : []),
      ]));
    }
    const result = parseCheckoutPdfPages(pages);
    expect(result.rooms.map(room => room.roomNo)).toEqual(["A103", "A104", "A107", "A207", "A208"]);
    expect(result.rooms.map(room => room.defects.length)).toEqual([6, 4, 9, 1, 1]);
    expect(result.rooms.flatMap(room => room.defects)).toHaveLength(21);
    expect(result.rooms.flatMap(room => room.defects).every(defect => !defect.needsReview)).toBe(true);
    expect(result.rooms[0].defects[0]).toMatchObject({
      sourceId: "DF-2026-0071", inspectionId: "PM-2026-0033", reportedDate: "2026-11-04",
      pageNumber: 4, y: 746, originalItem: "Kebersihan Lantai", originalFinding: "Kotor", title: "Floor dirty A103",
    });
    expect(result.rooms[0].defects[1].title).toBe("Wall moldy and paint peeling A103");
    expect(result.rooms[2].defects[6].description).toBe("Water hose not in proper condition");
    expect(result.rooms[2].defects[8]).toMatchObject({ missingQuantity: 1, expectedQuantity: 2, presentQuantity: 1, title: "Wardrobe missing 1 A107", translatedAction: "Replace / supply 1 unit" });
    expect(result.rooms[4].defects[0]).toMatchObject({ missingQuantity: 2, presentQuantity: 0, title: "Wardrobe missing 2 A208" });
    expect(result.warnings).toEqual([]);
  });

  it("does not create defects when a PDF contains only the summary or empty scans", () => {
    const result = parseCheckoutPdfPages([page(1, ["11/27/26, 5:29 PM Sistem Pemeriksaan Bilik", "1 DF-2026-0001 04/11/2026 Kebersihan Lantai", "PM-2026-0010 Kotor", "Blok A 1 A103 6 6"])]);
    expect(result.rooms).toEqual([]);
    expect(result.warnings.join(" ")).toContain("No detailed Block A / B defects");
    expect(parseCheckoutPdfPages([]).rooms).toEqual([]);
  });

  it("keeps multiline findings across page breaks while excluding running headers, photo captions and footer links", () => {
    const result = parseCheckoutPdfPages([
      page(5, ["DF-2026-0001 — Blok B / Aras 1 / B102 — Kebersihan Dinding", "Penemuan: Cat terkopek", "https://script.google.com/report 5/165"]),
      page(6, ["11/27/26, 5:29 PM Sistem Pemeriksaan Bilik", "Dinding kulat", "Status: Belum", "Dibaiki", "Sebelum", "Selepas", "Tiada gambar", "Log kemaskini:", "[2026-11-04 12:12] Dijana daripada pemeriksaan PM-2026-0001 oleh Inspector", "[2026-11-19 23:50] Status: Baru → Dalam Tindakan"]),
    ]);
    expect(result.rooms[0].defects[0]).toMatchObject({ originalFinding: "Cat terkopek Dinding kulat", sourceStatus: "Belum Dibaiki", sourceStatusEnglish: "Not repaired", reportedDate: "2026-11-04", inspectionId: "PM-2026-0001", pageNumber: 5, y: 800, needsReview: false });
  });

  it("uses the reported date instead of print, target, completion and status-log dates", () => {
    const result = parseCheckoutPdfPages([page(2, [
      "11/27/26, 5:29 PM Sistem Pemeriksaan Bilik",
      "1 DF-2026-0030 04/11/2026 Tandas Tinggi 09/11/2026 19/11/2026 Belum Dibaiki",
      "PM-2026-0085 Kotor",
      ...detail("DF-2026-0030", "A207", "Tandas", "Kotor"),
      "[2026-11-04 21:04] Dijana daripada pemeriksaan PM-2026-0085 oleh Inspector",
      "[2026-11-19 23:50] Disemak semula: kerosakan BELUM dibaiki",
    ])]);
    expect(result.rooms[0].defects[0].reportedDate).toBe("2026-11-04");
    expect(result.rooms[0].defects[0].sourceStatus).toBe("Baru");
  });

  it("deduplicates repeated detail sections by source ID and flags conflicting repeats", () => {
    const lines = detail("DF-2026-0001", "A103", "Kebersihan Lantai", "Kotor");
    const same = parseCheckoutPdfPages([page(1, lines), page(2, lines)]);
    expect(same.rooms[0].defects).toHaveLength(1);
    expect(same.warnings).toEqual([]);
    const conflict = parseCheckoutPdfPages([page(1, lines), page(2, detail("DF-2026-0001", "A103", "Kipas", "Kotor"))]);
    expect(conflict.rooms).toHaveLength(1);
    expect(conflict.rooms[0].defects[0].needsReview).toBe(true);
    expect(conflict.rooms[0].defects[0].conflictingDetails?.[0]).toMatchObject({ originalItem: "Kipas", originalFinding: "Kotor", pageNumber: 2 });
    expect(conflict.warnings.join(" ")).toContain("conflicting repeated details");
  });

  it("retains both rooms when the upstream report reuses a DF source ID, and requires review of each", () => {
    const result = parseCheckoutPdfPages([page(1, detail("DF-2026-0001", "B116", "Kipas", "Kotor")), page(2, detail("DF-2026-0001", "B117", "Kipas", "Kotor"))]);
    expect(result.rooms.map(room => room.roomNo)).toEqual(["B116", "B117"]);
    expect(result.rooms.flatMap(room => room.defects)).toHaveLength(2);
    expect(result.rooms.every(room => room.defects[0].needsReview)).toBe(true);
    expect(result.warnings.join(" ")).toContain("all room findings retained separately");
  });

  it("scopes summary dates and PM references to the room when source IDs are reused", () => {
    const result = parseCheckoutPdfPages([
      page(1, ["Bilik B116 Blok / Aras Blok B / Aras 1", "1 DF-2026-0001 04/11/2026 Kipas 09/11/2026", "PM-2026-0100 Kotor", ...detail("DF-2026-0001", "B116", "Kipas", "Kotor")]),
      page(2, ["Bilik B117 Blok / Aras Blok B / Aras 1", "1 DF-2026-0001 16/11/2026 Kipas 19/11/2026", "PM-2026-0200 Kotor", ...detail("DF-2026-0001", "B117", "Kipas", "Kotor")]),
    ]);
    expect(result.rooms[0].defects[0]).toMatchObject({ reportedDate: "2026-11-04", inspectionId: "PM-2026-0100" });
    expect(result.rooms[1].defects[0]).toMatchObject({ reportedDate: "2026-11-16", inspectionId: "PM-2026-0200" });
  });

  it("skips non-AB rooms explicitly without interpreting their numbers as an AB bedroom", () => {
    const result = parseCheckoutPdfPages([page(1, [
      ...detail("DF-2026-0001", "A103", "Kipas", "Kotor"),
      "DF-2026-0002 — T06 / Aras 1 / BK 01-01 — Aircond berfungsi", "Penemuan: 1 unit tidak berfungsi", "Status: Baru",
      "DF-2026-0003 — Blok A / Aras 1 / B103 — Kipas", "Penemuan: Kotor", "Status: Baru",
    ])]);
    expect(result.rooms.map(room => room.roomNo)).toEqual(["A103"]);
    expect(result.skippedRooms).toMatchObject([{ blockCode: "T06", roomNo: "BK 01-01", defectCount: 1 }, { blockCode: "A", roomNo: "B103", defectCount: 1 }]);
    expect(result.warnings.join(" ")).toContain("Outside Block A / B import scope");
    expect(result.warnings.join(" ")).toContain("does not match");
  });

  it("requires review for unknown terms, absent findings, unknown status and completed source work", () => {
    const missing = detail("DF-2026-0001", "A103", "Kipas", "Kotor").filter(line => !line.startsWith("Penemuan:"));
    const result = parseCheckoutPdfPages([page(1, [
      ...missing,
      ...detail("DF-2026-0002", "A103", "Kipas", "Masalah perlu disiasat"),
      "DF-2026-0003 — Blok A / Aras 1 / A103 — Kipas", "Penemuan: Kotor", "Status: Selesai", "Log kemaskini:",
      "DF-2026-0004 — Blok A / Aras 1 / A103 — Kipas", "Penemuan: Kotor", "Status: Semak", "Log kemaskini:",
    ])]);
    expect(result.rooms[0].defects.every(defect => defect.needsReview)).toBe(true);
    expect(result.rooms[0].defects[0].description).toBe("");
    expect(result.rooms[0].defects[1].originalFinding).toBe("Masalah perlu disiasat");
    expect(result.rooms[0].defects[2].reviewReason).toContain("already reports this defect completed");
    expect(result.warnings.join(" ")).toContain("4 source defects require");
  });

  it("retains an unknown corrective action and requests review instead of inventing an instruction", () => {
    const result = parseCheckoutPdfPages([page(1, detail("DF-2026-0001", "A103", "Kipas", "Kotor", ["Tindakan: Sila rujuk pegawai teknikal"]))]);
    expect(result.rooms[0].defects[0]).toMatchObject({ description: "Fan dirty", originalAction: "Sila rujuk pegawai teknikal", needsReview: true });
    expect(result.rooms[0].defects[0].translatedAction).toBeUndefined();
  });
});

describe("independent room-report completeness reconciliation", () => {
  it("accepts five complete rooms extracted from a larger run without requiring its global 75 rooms", () => {
    const sample = ["A103", "A104", "A107", "A207", "A208"];
    const counts = [6, 4, 9, 1, 1];
    let id = 1;
    const result = parseCheckoutPdfPages([
      page(1, ["RINGKASAN MENGIKUT BILIK (75 bilik · 212 kerosakan)", "Jumlah 212", "1 Blok A 1 A103 6 6", "75 T06 3 STUDIO 4 2 2"]),
      ...sample.map((room, index) => page(index + 2, completeRoom(room, Array.from({ length: counts[index] }, () => `DF-2026-${String(id++).padStart(4, "0")}`)))),
    ]);
    expect(result.rooms.map(room => room.defects.length)).toEqual(counts);
    expect(result.rooms.flatMap(room => room.defects)).toHaveLength(21);
    expect(result.blockingErrors).toEqual([]);
  });

  it("blocks the entire file when a final room is truncated before its last source status", () => {
    const secondRoom = completeRoom("A104", ["DF-2026-0002"]);
    const cutAt = secondRoom.lastIndexOf("Status: Baru");
    const result = parseCheckoutPdfPages([page(1, completeRoom("A103", ["DF-2026-0001"])), page(2, secondRoom.slice(0, cutAt))]);
    expect(result.rooms).toHaveLength(2); // Diagnostic output is retained for the error UI.
    expect(result.blockingErrors.join(" ")).toContain("A104 / DF-2026-0002: the finding or source status is missing or truncated");
  });

  it("blocks an omitted detailed entry even when all other room fields parse successfully", () => {
    const full = completeRoom("A103", ["DF-2026-0001", "DF-2026-0002"]);
    const omitted = full.slice(0, full.findIndex(line => line.startsWith("DF-2026-0002 —")));
    const result = parseCheckoutPdfPages([page(1, omitted)]);
    expect(result.rooms[0].defects).toHaveLength(1);
    expect(result.blockingErrors.join(" ")).toContain("header declares 2 defects but only 1 detailed defect sections");
    expect(result.blockingErrors.join(" ")).toContain("missing detailed sections for DF-2026-0002");
  });

  it("compares exact source IDs, so matching counts cannot conceal an omitted/replaced defect", () => {
    const lines = completeRoom("A103", ["DF-2026-0001"]);
    lines[lines.findIndex(line => line.startsWith("DF-2026-0001 —"))] = "DF-2026-0099 — Blok A / Aras 1 / A103 — Kipas";
    const result = parseCheckoutPdfPages([page(1, lines)]);
    expect(result.rooms[0].defects).toHaveLength(1);
    expect(result.blockingErrors.join(" ")).toContain("missing detailed sections for DF-2026-0001");
    expect(result.blockingErrors.join(" ")).toContain("detailed references absent from its room table: DF-2026-0099");
  });

  it("blocks a foreign room's detail from taking the place of the table's expected detail", () => {
    const lines = completeRoom("A103", ["DF-2026-0001"]);
    lines[lines.findIndex(line => line.startsWith("DF-2026-0001 —"))] = "DF-2026-0001 — Blok B / Aras 1 / B103 — Kipas";
    const result = parseCheckoutPdfPages([page(1, lines)]);
    expect(result.blockingErrors.join(" ")).toContain("belongs to B103, outside its room section A103");
    expect(result.blockingErrors.join(" ")).toContain("B103: no room header and DF table were included");
  });

  it("allows the same upstream DF number in two complete room sections without cross-room count loss", () => {
    const result = parseCheckoutPdfPages([
      page(1, completeRoom("B116", ["DF-2026-0599", "DF-2026-0600"])),
      page(2, completeRoom("B117", ["DF-2026-0599", "DF-2026-0600"])),
    ]);
    expect(result.rooms.map(room => room.defects.length)).toEqual([2, 2]);
    expect(result.rooms.flatMap(room => room.defects).every(defect => defect.needsReview)).toBe(true);
    expect(result.blockingErrors).toEqual([]);
  });

  it("blocks inconsistent header counts independently of the detailed-section parser", () => {
    const result = parseCheckoutPdfPages([page(1, completeRoom("A103", ["DF-2026-0001"], 2))]);
    expect(result.blockingErrors.join(" ")).toContain("header declares 2 defects but the room table contains 1 unique DF references");
    const noCount = completeRoom("A103", ["DF-2026-0001"]).filter(line => !line.startsWith("Kerosakan "));
    expect(parseCheckoutPdfPages([page(1, noCount)]).blockingErrors.join(" ")).toContain("Kerosakan count is missing");
  });

  it("blocks malformed detail locations instead of accepting the other successfully parsed rooms", () => {
    const lines = completeRoom("A104", ["DF-2026-0002"]);
    lines[lines.findIndex(line => line.startsWith("DF-2026-0002 —"))] = "DF-2026-0002 — Blok A / A104 — Kipas";
    const result = parseCheckoutPdfPages([page(1, completeRoom("A103", ["DF-2026-0001"])), page(2, lines)]);
    expect(result.rooms.map(room => room.roomNo)).toEqual(["A103"]);
    expect(result.blockingErrors.join(" ")).toContain("Unrecognised defect detail heading on page 2");
    expect(result.blockingErrors.join(" ")).toContain("A104: missing detailed sections for DF-2026-0002");
  });

  it("blocks an AB block/room mismatch even though that invalid entry is excluded from diagnostic rooms", () => {
    const lines = completeRoom("A103", ["DF-2026-0001"]);
    lines[lines.findIndex(line => line.startsWith("DF-2026-0001 —"))] = "DF-2026-0001 — Blok A / Aras 1 / B103 — Kipas";
    const result = parseCheckoutPdfPages([page(1, lines)]);
    expect(result.rooms).toEqual([]);
    expect(result.blockingErrors.join(" ")).toContain("Block / room mismatch for DF-2026-0001");
  });

  it("excludes known T06 sections without false blocking of complete AB rooms", () => {
    const result = parseCheckoutPdfPages([
      page(1, completeRoom("A103", ["DF-2026-0001"])),
      page(2, ["REKOD KEROSAKAN BILIK", "Bilik BK 01-01 Blok / Aras T06 / Aras 1", "Kerosakan 1 (1 belum selesai) Susunan Bilik 62 daripada 75",
        "1 DF-2026-0002 04/11/2026 Aircond berfungsi", "BUTIRAN & BUKTI PEMBAIKAN",
        "DF-2026-0002 — T06 / Aras 1 / BK 01-01 — Aircond berfungsi", "Penemuan: 1 unit tidak berfungsi", "Status: Baru"]),
    ]);
    expect(result.rooms.map(room => room.roomNo)).toEqual(["A103"]);
    expect(result.skippedRooms[0]).toMatchObject({ blockCode: "T06", roomNo: "BK 01-01" });
    expect(result.blockingErrors).toEqual([]);
  });

  it("requires the room manifest for a PDF starting mid-room and rejects an incomplete room header", () => {
    const midRoom = parseCheckoutPdfPages([page(1, detail("DF-2026-0001", "A103", "Kipas", "Kotor"))]);
    expect(midRoom.blockingErrors.join(" ")).toContain("no room header and DF table were included");
    const noLocation = parseCheckoutPdfPages([page(1, ["REKOD KEROSAKAN BILIK", "Bilik A103 Blok / Aras unreadable", ...detail("DF-2026-0001", "A103", "Kipas", "Kotor")])]);
    expect(noLocation.blockingErrors.join(" ")).toContain("Unrecognised room location header");
  });

  it("keeps unfamiliar translations as review work without misclassifying a complete report as structurally incomplete", () => {
    const lines = completeRoom("A103", ["DF-2026-0001"]);
    lines[lines.findIndex(line => line.startsWith("Penemuan:"))] = "Penemuan: Masalah perlu disiasat";
    const result = parseCheckoutPdfPages([page(1, lines)]);
    expect(result.rooms[0].defects[0].needsReview).toBe(true);
    expect(result.blockingErrors).toEqual([]);
  });
});

describe("conservative Malay finding translation", () => {
  it.each([
    ["Kebersihan Siling", "Kotor", "Ceiling moldy"],
    ["Siling", "DIRTY", "Ceiling moldy"],
    ["Ceiling", "ceiling dirty", "Ceiling moldy"],
    ["Kebersihan Siling", "siling kotor", "Ceiling moldy"],
    ["Kebersihan Dinding", "KOTOR", "Wall stain"],
    ["Dinding", "dirty", "Wall stain"],
    ["Wall", "wall dirty", "Wall stain"],
    ["Kebersihan Dinding", "dinding kotor", "Wall stain"],
    ["Langsir", "Kotor", "Curtain dirty"],
    ["Floor trap", "Kotor", "Floor trap dirty"],
    ["Meja", "Meja kotor", "Table dirty"],
    ["Pintu", "Kotor", "Door dirty"],
    ["Almari", "Kotor", "Wardrobe dirty"],
    ["Katil", "Kotor", "Bed dirty"],
  ])("uses the confirmed December wording for %s / %s", (item, finding, description) => {
    expect(translateCheckoutPdfFinding(item, finding, "B510")).toEqual({ description, title: `${description} B510`, needsReview: false });
  });

  it("retains original Kotor findings while displaying wall stain and ceiling moldy as maintenance work", () => {
    const result = parseCheckoutPdfPages([page(1, [
      ...detail("DF-2026-0001", "B510", "Kebersihan Dinding", "Kotor"),
      ...detail("DF-2026-0002", "B510", "Kebersihan Siling", "Kotor"),
    ])]);
    expect(result.rooms[0].defects.map(defect => ({ item: defect.originalItem, finding: defect.originalFinding, description: defect.description }))).toEqual([
      { item: "Kebersihan Dinding", finding: "Kotor", description: "Wall stain" },
      { item: "Kebersihan Siling", finding: "Kotor", description: "Ceiling moldy" },
    ]);
  });

  it("does not collapse compound or mismatched findings into a single dirty category", () => {
    expect(translateCheckoutPdfFinding("Kebersihan Dinding", "Kotor dan kulat", "B510").description).toBe("Wall dirty and moldy");
    expect(translateCheckoutPdfFinding("Kebersihan Siling", "Kotor dan kulat", "B510").description).toBe("Ceiling dirty and moldy");
    for (const [item, finding] of [["Kebersihan Dinding", "Siling kotor"], ["Kebersihan Siling", "Dinding kotor"], ["Curtain", "Meja kotor"], ["Wall", "Dirty and leaking"]]) {
      expect(translateCheckoutPdfFinding(item, finding, "B510")).toMatchObject({ description: "", needsReview: true });
    }
  });

  it.each([
    ["Kebersihan Lantai", "bersihkan", "Floor dirty"],
    ["Kipas", "bersihkan", "Fan dirty"],
    ["Kebersihan Dinding", "Dinding Basah", "Damp wall"],
    ["Sinki", "Air slow", "Low water pressure"],
    ["Paip Air", "Air slow", "Low water pressure"],
    ["Kebersihan Siling", "Bersawang", "Cobwebs on ceiling"],
    ["Kebersihan Siling", "Sawang", "Cobwebs on ceiling"],
    ["Kebersihan Dinding", "bersihkan", "Wall stain"],
    ["  KEBERSIHAN\u00a0 DINDING ", " BERSIHKAN. ", "Wall stain"],
    ["Kebersihan Siling", "bersihkan", "Ceiling moldy"],
    ["Kipas", "KIPAS   KOTOR", "Fan dirty"],
    ["Tandas", "TANDAS KOTOR", "Toilet dirty"],
    ["Toilet", "tandas kotor", "Toilet dirty"],
    ["WC", "TANDAS KOTOR", "WC dirty"],
    ["Mangkuk Tandas", "Kotor", "WC dirty"],
  ])("reuses Kevin's confirmed wording for %s / %s without another wording check", (item, finding, description) => {
    expect(translateCheckoutPdfFinding(item, finding, "B317")).toEqual({
      description, title: `${description} B317`, needsReview: false,
    });
  });

  it("keeps the source text and unrelated source-status review when using an approved translation", () => {
    const lines = [
      ...detail("DF-2026-0001", "B317", "Kebersihan Dinding", "bersihkan"),
      ...detail("DF-2026-0002", "B317", "Kebersihan Siling", "bersihkan").map(line => line === "Status: Baru" ? "Status: Selesai" : line),
    ];
    const defects = parseCheckoutPdfPages([page(1, lines)]).rooms[0].defects;
    expect(defects[0]).toMatchObject({
      originalItem: "Kebersihan Dinding", originalFinding: "bersihkan", description: "Wall stain", needsReview: false,
    });
    expect(defects[1]).toMatchObject({
      originalItem: "Kebersihan Siling", originalFinding: "bersihkan", description: "Ceiling moldy", needsReview: true,
    });
    expect(defects[1].reviewReason).toContain("already reports this defect completed");
  });

  it.each([
    ["Kebersihan Siling", "bersihkan dan bocor"],
    ["Tandas", "KIPAS KOTOR"],
    ["Kipas", "TANDAS KOTOR"],
    ["Kipas", "KIPAS KOTOR tetapi bunyi pelik"],
  ])("does not extend the confirmed wording to an unapproved or conflicting %s / %s", (item, finding) => {
    expect(translateCheckoutPdfFinding(item, finding, "B328")).toMatchObject({
      description: "", title: "English translation required B328", needsReview: true,
    });
  });

  it("retains compound findings and does not replace the generic source item with a different fixture", () => {
    expect(translateCheckoutPdfFinding("Tandas", "Kotor Dan Kulat", "A210").description).toBe("Toilet dirty and moldy");
    expect(translateCheckoutPdfFinding("Shower", "Bocor", "A103").description).toBe("Shower leaking");
    expect(translateCheckoutPdfFinding("Kebersihan Siling", "kulat dan ada air", "A103").description).toBe("Ceiling moldy with water present");
    expect(translateCheckoutPdfFinding("Paip Air", "Hose tidak dalam keadaan sepatutnya", "A107").description).toBe("Water hose not in proper condition");
  });

  it("requires review for contradictory quantities and uncertain inventory remarks", () => {
    const conflict = translateCheckoutPdfFinding("Inventori: Almari pakaian", "Almari pakaian: dijangka 2, ada 1 (kurang 2)", "A107");
    expect(conflict.needsReview).toBe(true);
    expect(conflict.description).toBe("");
    const uncertain = translateCheckoutPdfFinding("Inventori: Kerusi", "Kerusi: dijangka 2, ada 1 (kurang 1) — Tak pasti", "A107");
    expect(uncertain).toMatchObject({ missingQuantity: 1, needsReview: true });
    expect(uncertain.reviewReason).toContain("Tak pasti");
  });

  it("preserves unknown original wording for review rather than dropping extra qualifiers", () => {
    expect(translateCheckoutPdfFinding("Kipas", "Kotor tetapi bunyi pelik", "A107")).toMatchObject({ description: "", needsReview: true });
    expect(translateCheckoutPdfFinding("Alat lain", "Kotor", "A107")).toMatchObject({ description: "", needsReview: true });
  });

  it("recognises only detailed location headers, including T06 identifiers for explicit skipping", () => {
    expect(parseCheckoutPdfDetailHeading("1 DF-2026-0001 04/11/2026 Kipas Kotor")).toBeNull();
    expect(parseCheckoutPdfDetailHeading("DF-2026-0001 — Blok A / Aras 1 / A103 — Kipas")).toMatchObject({ sourceId: "DF-2026-0001", blockCode: "A", roomNo: "A103", originalItem: "Kipas" });
    expect(parseCheckoutPdfDetailHeading("DF-2026-0002 — T06 / Aras 1 / BK 01-01 — Aircond berfungsi")).toMatchObject({ blockCode: "T06", roomNo: "BK 01-01" });
  });
});

describe("UTMSPACE PM checklists", () => {
  const header = [
    "CHECKLIST PREVENTIVE MAINTENANCE BILIK ASRAMA", "SEKSYEN FASILITI",
    "Blok / Bangunan Blok B Aras 2", "No. Bilik B204 Kapasiti 2",
    "Tarikh Pemeriksaan 14/12/2026 Pemeriksa / PIC Inspector",
    "No. Rujukan PM-2026-9999",
    "RINGKASAN TINDAKAN MENGIKUT PIHAK BERTANGGUNGJAWAB",
    "Pihak Bil. Item / Penemuan", "item",
    "K-Hotel 2 1. Kebersihan Dinding (kulat)", "2. Kebersihan Siling (kulat)",
  ];
  const lineItems = [
    "A. KEBERSIHAN", "Bil. Item Pemeriksaan Kekerapan Status Kritikaliti Tanggungjawab Tindakan Pembetulan PIC",
    "1 Kebersihan Lantai Bulanan ☑ OK ☐ Not OK Rendah",
    "2 Kebersihan Dinding Bulanan ☐ OK ☑ Not OK Rendah K-Hotel",
    "Penemuan: kulat", "[Gambar 1]",
    "3 Kebersihan Siling Bulanan ☐ OK ☑ Not OK Rendah K-Hotel",
    "Penemuan: kulat [Gambar 2]",
    "REKOD TINDAKAN PEMBETULAN", "Bil. Item / Penemuan Tindakan Pembetulan PIC Tarikh Aduan Tarikh Siap Verification", "Tiada",
    "Catatan: [Semakan pembetulan]", "Disediakan oleh (Pemeriksa) Disemak oleh Disahkan oleh",
  ];
  const cards = [
    { number:1,itemNo:2,originalItem:"Kebersihan Dinding",originalFinding:"kulat",xMin:38,xMax:305,y:769 },
    { number:2,itemNo:3,originalItem:"Kebersihan Siling",originalFinding:"kulat",xMin:305,xMax:595,y:769 },
  ];
  const pm = (mutate: (lines:string[])=>string[] = lines=>lines, photoCards=cards) => [
    page(1,mutate([...header,...lineItems])),
    {...page(2,["LAMPIRAN GAMBAR"]),pmPhotoCards:photoCards},
  ];

  it("creates only real Not OK rows with stable source PM and checklist item IDs", () => {
    const result=parseCheckoutPdfPages(pm());
    expect(result.blockingErrors).toEqual([]);
    expect(result.rooms[0]).toMatchObject({roomNo:"B204",blockCode:"B",level:"2"});
    expect(result.rooms[0].defects).toMatchObject([
      {sourceId:"PM-2026-9999-ITEM-2",inspectionId:"PM-2026-9999",originalItem:"Kebersihan Dinding",originalFinding:"kulat",description:"Wall moldy",sourceStatus:"Not OK",reportedDate:"2026-12-14",needsReview:true,pmPhotoNumbers:[1]},
      {sourceId:"PM-2026-9999-ITEM-3",inspectionId:"PM-2026-9999",originalItem:"Kebersihan Siling",originalFinding:"kulat",description:"Ceiling moldy",sourceStatus:"Not OK",reportedDate:"2026-12-14",needsReview:true,pmPhotoNumbers:[2]},
    ]);
  });

  // A merged file retains the original header, but the physical page numbers
  // and repeated item/Gambar ordinals belong to independent room sections.
  const section = (room: string, ref: string, start: number, mutate: (lines:string[])=>string[] = lines=>lines, photoCards=cards) =>
    pm(lines=>mutate(lines.map(text=>text
      .replace("Blok B Aras 2",`Blok ${room[0]} Aras ${room[1]}`)
      .replace("B204 Kapasiti",`${room} Kapasiti`)
      .replace("PM-2026-9999",ref))),photoCards)
      .map((value,index)=>({...value,pageNumber:start+index}));

  it("reads independent PM rooms from one combined report, preserving physical page provenance", () => {
    const result = parseCheckoutPdfPages([
      ...section("B204","PM-2026-9999",1),
      ...section("A107","PM-2026-1000",3),
    ]);
    expect(result.blockingErrors).toEqual([]);
    expect(result.rooms.map(room=>room.roomNo)).toEqual(["B204","A107"]);
    expect(result.rooms[0].defects.map(defect=>[defect.sourceId,defect.pageNumber,defect.pmPhotoNumbers])).toEqual([
      ["PM-2026-9999-ITEM-2",1,[1]], ["PM-2026-9999-ITEM-3",1,[2]],
    ]);
    expect(result.rooms[1].defects.map(defect=>[defect.sourceId,defect.pageNumber,defect.pmPhotoNumbers])).toEqual([
      ["PM-2026-1000-ITEM-2",3,[1]], ["PM-2026-1000-ITEM-3",3,[2]],
    ]);
  });

  it("reads 100 complete independent PM rooms in one 200-page synthetic report", () => {
    const pages = Array.from({length:100},(_,index)=>section(`A${100+index}`,`PM-2026-${1000+index}`,index*2+1)).flat();
    const result = parseCheckoutPdfPages(pages);
    expect(result.blockingErrors).toEqual([]);
    expect(result.rooms).toHaveLength(100);
    expect(result.rooms.flatMap(room=>room.defects)).toHaveLength(200);
    expect(result.rooms[99].defects[0]).toMatchObject({sourceId:"PM-2026-1099-ITEM-2",pageNumber:199});
  });

  it("never borrows matching photo/card ordinals from another room when a section is incomplete", () => {
    const result = parseCheckoutPdfPages([
      ...section("B204","PM-2026-9999",1,c=>c,cards.slice(0,1)),
      ...section("A107","PM-2026-1000",3),
    ]);
    expect(result.blockingErrors).toEqual([expect.stringContaining("B204: Gambar 2")]);
    expect(result.blockingErrors.every(message=>!message.startsWith("A107"))).toBe(true);
  });

  it("blocks duplicate physical rooms or duplicate inspection references rather than combining their findings", () => {
    const first = section("B204","PM-2026-9999",1);
    expect(parseCheckoutPdfPages([...first,...section("B204","PM-2026-1000",3)]).blockingErrors.join(" ")).toContain("duplicate PM room header");
    expect(parseCheckoutPdfPages([...first,...section("A107","PM-2026-9999",3)]).blockingErrors.join(" ")).toContain("duplicate PM inspection reference");
  });

  it("rejects a missing second room header field while leaving the first room's identity authoritative", () => {
    const result = parseCheckoutPdfPages([
      ...section("B204","PM-2026-9999",1),
      ...section("A107","PM-2026-1000",3,lines=>lines.filter(text=>!text.startsWith("No. Rujukan"))),
    ]);
    expect(result.rooms).toEqual([]);
    expect(result.blockingErrors.join(" ")).toContain("Page 3");
  });

  it.each([
    "REKOD KEROSAKAN BILIK","RINGKASAN MENGIKUT BILIK","BUTIRAN & BUKTI PEMBAIKAN","DF-2026-0001 — Blok A / Aras 1 / A103 — Kipas",
  ])("does not treat a legacy DF page as PM continuation: %s", heading => {
    const pmPages=section("B204","PM-2026-9999",1);
    expect(parseCheckoutPdfPages([...pmPages,page(3,[heading])]).blockingErrors.join(" ")).toContain("do not mix PM and DF");
    expect(parseCheckoutPdfPages([page(1,[heading]),...section("B204","PM-2026-9999",2)]).blockingErrors.join(" ")).toContain("do not mix PM and DF");
  });

  it("surfaces the explicit wardrobe Catatan as a separate reviewed note and never makes up an item number or photo", () => {
    const result=parseCheckoutPdfPages(pm(lines=>lines.map(text=>text.startsWith("Catatan:")?text+" almari berkulat":text)));
    expect(result.blockingErrors).toEqual([]);
    expect(result.rooms[0].defects[2]).toMatchObject({sourceId:"PM-2026-9999-NOTE-1",pmSourceKind:"note",originalItem:"Almari",originalFinding:"almari berkulat",sourceStatus:"Catatan [Semakan pembetulan]",description:"Wardrobe moldy",needsReview:true,pmPhotoNumbers:[]});
    expect(result.warnings.join(" ")).toContain("outside the checklist total");
  });

  it("blocks a missing or swapped evidence card and mismatching original appendix finding", () => {
    expect(parseCheckoutPdfPages(pm(lines=>lines,cards.slice(0,1))).blockingErrors.join(" ")).toContain("Gambar 2");
    expect(parseCheckoutPdfPages(pm(lines=>lines,[{...cards[0],itemNo:3},cards[1]])).blockingErrors.join(" ")).toContain("does not match");
    expect(parseCheckoutPdfPages(pm(lines=>lines,[{...cards[0],originalFinding:"kotor"},cards[1]])).blockingErrors.join(" ")).toContain("does not match");
  });

  it("blocks summary mismatch and finding attached to a checked OK row", () => {
    expect(parseCheckoutPdfPages(pm(lines=>lines.map(text=>text.replace("K-Hotel 2 1.","K-Hotel 3 1.")))).blockingErrors.join(" ")).toContain("summary count");
    expect(parseCheckoutPdfPages(pm(lines=>lines.map(text=>text.replace("Dinding Bulanan ☐ OK ☑ Not OK","Dinding Bulanan ☑ OK ☐ Not OK")))).blockingErrors.join(" ")).toContain("checked OK but also contains a finding");
  });

  it.each(["UTMSPACE","K-Hotel / UTM","K-Hotel dan UTMSPACE"])("blocks unconfirmed or mixed ownership: %s", owner => {
    const result=parseCheckoutPdfPages(pm(lines=>lines.map(text=>text.startsWith("2 Kebersihan Dinding")?text.replace("K-Hotel",owner):text)));
    expect(result.blockingErrors.join(" ")).toContain("responsibility");
  });

  it("surfaces arbitrary Catatan for review only without creating an action or guessing English", () => {
    const result=parseCheckoutPdfPages(pm(lines=>lines.map(text=>text.startsWith("Catatan:")?text+" unknown note":text)));
    expect(result.blockingErrors).toEqual([]);
    expect(result.rooms[0].defects[2]).toMatchObject({pmSourceKind:"note",originalItem:"Catatan",originalFinding:"unknown note",description:"",needsReview:true,importBlockReason:expect.stringContaining("Clarify ownership"),pmPhotoNumbers:[]});
    expect(result.rooms[0].defects[2].pmSourceResponsibility).toBeUndefined();
    expect(result.rooms[0].defects[2].originalAction).toBeUndefined();
    expect(parseCheckoutPdfPages(pm()).rooms[0].defects).toHaveLength(2); // marker-only Catatan is not a finding
  });

  it.each([
    ["A108", "PM-2026-0492", "Kotor", "Holder tingkap tiada", "Floor dirty", "Window handle missing"],
    ["A430", "PM-2026-0471", "Masih kotor & ada rambut", "Lampu belajar tak menyala", "Floor dirty with hair", "Study table light not working"],
  ])("keeps the exact 15 Dec %s approved findings separate from their original PM checklist and still explicitly reviewable", (room, ref, finding, note, floor, repair) => {
    const lines = header.slice(0, -2).map(text => text
      .replace("Blok B Aras 2", `Blok A Aras ${room[1]}`)
      .replace("B204 Kapasiti", `${room} Kapasiti`)
      .replace("PM-2026-9999", ref).replace("14/12/2026", "15/12/2026"));
    lines.push(`K-Hotel 1 1. Kebersihan Lantai (${finding})`, "A. KEBERSIHAN",
      "1 Kebersihan Lantai Bulanan ☐ OK ☑ Not OK Rendah K-Hotel", `Penemuan: ${finding}`,
      "REKOD TINDAKAN PEMBETULAN", "Bil. Item / Penemuan Tindakan Pembetulan PIC Tarikh Aduan Tarikh Siap Verification", "Tiada",
      `Catatan: [Semakan pembetulan] ${note}`);
    const result = parseCheckoutPdfPages([page(1, lines)]);
    expect(result.blockingErrors).toEqual([]);
    expect(result.rooms[0].defects).toMatchObject([
      {sourceId:`${ref}-ITEM-1`, originalFinding:finding, description:floor, needsReview:true, pmPhotoNumbers:[]},
      {sourceId:`${ref}-NOTE-1`, originalFinding:note, description:repair, needsReview:true, pmPhotoNumbers:[]},
    ]);
    expect(result.rooms[0].defects.every(defect => !defect.importBlockReason)).toBe(true);
    expect(result.warnings.join(" ")).toContain("Kevin confirmed");
    const later = parseCheckoutPdfPages([page(1,lines.map(text=>text.replace("15/12/2026","16/12/2026")))]);
    expect(later.rooms[0].defects[1].importBlockReason).toContain("Clarify ownership");
  });

  it("exposes exact new correction-register entries as original evidence, not duplicate or completed work", () => {
    const result=parseCheckoutPdfPages(pm(lines=>lines.flatMap(text=>text==="Tiada"?[
      "1 Kebersihan Dinding K- 14/12/2026 - Baru", "kulat (DF-2026- Hotel", "3001)",
      "2 Kebersihan Siling K-Hotel 14/12/2026 - Baru", "kulat (DF-2026-3002)",
    ]:[text])));
    expect(result.blockingErrors).toEqual([]);
    expect(result.rooms[0].defects).toHaveLength(2);
    const first=result.rooms[0].defects[0];
    expect(first).toMatchObject({sourceId:"PM-2026-9999-ITEM-2",sourceStatus:"Not OK",pmSourceResponsibility:"K-Hotel",pmCorrectionReference:{sourceId:"DF-2026-3001",reportedDate:"2026-12-14",sourceStatus:"Baru",pic:"K-Hotel",pageNumber:1},conflictingDetails:[{originalItem:"Kebersihan Dinding",originalFinding:"kulat",originalAction:expect.stringContaining("DF-2026-3001"),sourceStatus:"Baru"}]});
    expect(result.rooms[0].defects[1].pmCorrectionReference?.sourceId).toBe("DF-2026-3002");
  });

  it.each([
    "2 Kebersihan Siling repaired", // unknown row/action
    "2 Kebersihan Siling K-Hotel 14/12/2026 - Selesai", // not new
    "2 Kebersihan Siling K-Hotel 14/12/2026 15/12/2026 Baru", // completion date
    "2 Kebersihan Siling K-Hotel 15/12/2026 - Baru", // mismatched date
    "2 Kebersihan Siling UTMSPACE 14/12/2026 - Baru", // mismatched owner
    "2 Kebersihan Siling painted K-Hotel 14/12/2026 - Baru", // actual additional action
  ])("blocks correction records that are not exact current unrepaired findings: %s", bad => {
    const result=parseCheckoutPdfPages(pm(lines=>lines.flatMap(text=>text==="Tiada"?[
      "1 Kebersihan Dinding K-Hotel 14/12/2026 - Baru", "kulat (DF-2026-3001)",bad,"kulat (DF-2026-3002)",
    ]:[text])));
    expect(result.blockingErrors.join(" ")).toMatch(/correction record/);
  });

  it("blocks new correction registers with mismatching findings, missing or duplicate genuine DF numbers", () => {
    for(const tail of ["retak (DF-2026-3002)","kulat", "kulat (DF-2026-3001)"]){
      const result=parseCheckoutPdfPages(pm(lines=>lines.flatMap(text=>text==="Tiada"?[
        "1 Kebersihan Dinding K-Hotel 14/12/2026 - Baru", "kulat (DF-2026-3001)",
        "2 Kebersihan Siling K-Hotel 14/12/2026 - Baru",tail,
      ]:[text])));
      expect(result.blockingErrors.join(" ")).toMatch(/correction record/);
    }
  });

  it("rejects duplicated genuine DF action references across independent PM rooms", () => {
    const register=(lines:string[])=>lines.flatMap(text=>text==="Tiada"?[
      "1 Kebersihan Dinding K-Hotel 14/12/2026 - Baru", "kulat (DF-2026-3001)",
      "2 Kebersihan Siling K-Hotel 14/12/2026 - Baru", "kulat (DF-2026-3002)",
    ]:[text]);
    const result=parseCheckoutPdfPages([...section("B204","PM-2026-9999",1,register),...section("A107","PM-2026-1000",3,register)]);
    expect(result.blockingErrors.join(" ")).toContain("duplicate DF action-register reference");
  });

  it("retains an explicitly UTMSPACE-only PM room and its evidence for ownership review", () => {
    const roomLines=[
      ...header.slice(0,-2).map(text=>text.replace("Blok B Aras 2","Blok A Aras 5").replace("B204 Kapasiti","A524 Kapasiti")),
      "UTMSPACE 1 1. Soket Elektrik (Rosak)","A. ELEKTRIK",
      "7 Soket Elektrik Bulanan ☐ OK ☑ Not OK Tinggi UTMSPACE","Penemuan: Rosak [Gambar 1]",
      "REKOD TINDAKAN PEMBETULAN","Bil. Item / Penemuan Tindakan Pembetulan PIC Tarikh Aduan Tarikh Siap Verification","Tiada",
      "Disediakan oleh (Pemeriksa) Disemak oleh Disahkan oleh",
    ];
    const result=parseCheckoutPdfPages([page(1,roomLines),{...page(2,["LAMPIRAN GAMBAR"]),pmPhotoCards:[{number:1,itemNo:7,originalItem:"Soket Elektrik",originalFinding:"Rosak",xMin:38,xMax:595,y:769}]}]);
    expect(result.blockingErrors).toEqual([]);
    expect(result.rooms[0]).toMatchObject({roomNo:"A524",defects:[{pmSourceResponsibility:"UTMSPACE",needsReview:true,sourceStatus:"Not OK",pmPhotoNumbers:[1],originalAction:expect.stringContaining("UTMSPACE")}]});
  });

  it("reconciles both owner summaries and action rows without moving source ownership into KLG work", () => {
    const result=parseCheckoutPdfPages(pm(lines=>lines.flatMap(text=>{
      if(text.startsWith("K-Hotel 2 1."))return["UTMSPACE 1 1. Kebersihan Dinding (kulat)"];
      if(text.startsWith("2. Kebersihan Siling"))return["K-Hotel 1 1. Kebersihan Siling (kulat)"];
      if(text.startsWith("2 Kebersihan Dinding"))return[text.replace("K-Hotel","UTMSPACE")];
      if(text==="Tiada")return["1 Kebersihan Dinding 14/12/2026 - Baru","kulat (DF-2026-3001)","2 Kebersihan Siling K-Hotel 14/12/2026 - Baru","kulat (DF-2026-3002)"];
      return[text];
    })));
    expect(result.blockingErrors).toEqual([]);
    expect(result.rooms[0].defects.map(defect=>defect.pmSourceResponsibility)).toEqual(["UTMSPACE","K-Hotel"]);
    expect(result.rooms[0].defects[0].pmCorrectionReference?.pic).toBeUndefined();
  });

  it("does not attach a succeeding N/A row or inventory section to the previous checklist finding", () => {
    const result=parseCheckoutPdfPages(pm(lines=>lines.flatMap(text=>{
      if(text==="[Gambar 1]")return[text,"13 Grill Bulanan N/A Tinggi"];
      if(text==="Penemuan: kulat [Gambar 2]")return[text,"SEMAKAN INVENTORI BILIK (KUANTITI)","Bil. Item Dijangka Ada Kurang Catatan","1 Rak buku 1 1 0"];
      return[text];
    })));
    expect(result.blockingErrors).toEqual([]);
    expect(result.rooms[0].defects.map(defect=>defect.originalFinding)).toEqual(["kulat","kulat"]);
  });

  it.each([
    ["Sinki","Air perlahan","Low water pressure","Confirm"],
    ["Kebersihan Lantai","masih kotor","Floor dirty","still dirty"],
    ["Kebersihan Lantai","Sangat kotor","Floor dirty","very dirty"],
    ["Bau Pengudaraan","masih hapak","Room still smells musty","Confirm"],
  ])("offers exact reviewed PM wording for %s / %s", (item,finding,description,reviewText) => {
    const lines=[...header.slice(0,-2),`K-Hotel 1 1. ${item} (${finding})`,"A. PEMERIKSAAN",
      `2 ${item} Bulanan ☐ OK ☑ Not OK Rendah K-Hotel`,`Penemuan: ${finding}`,
      "REKOD TINDAKAN PEMBETULAN","Bil. Item / Penemuan Tindakan Pembetulan PIC Tarikh Aduan Tarikh Siap Verification","Tiada"];
    const parsed=parseCheckoutPdfPages([page(1,lines)]);
    expect(parsed.blockingErrors).toEqual([]);
    expect(parsed.rooms[0].defects[0]).toMatchObject({description,originalItem:item,originalFinding:finding,needsReview:true,reviewReason:expect.stringContaining(reviewText)});
  });

  it.each([
    ["Kebersihan Lantai","Masih kotor & ada rambut"],
    ["Kebersihan Lantai","Sangat kotor dan bocor"],
    ["Kebersihan Dinding","masih bersawang"],
    ["Kebersihan Dinding","Air perlahan"],
  ])("does not turn a different or compound PM source into a confirmed work description: %s / %s", (item,finding) => {
    const lines=[...header.slice(0,-2),`K-Hotel 1 1. ${item} (${finding})`,"A. PEMERIKSAAN",
      `2 ${item} Bulanan ☐ OK ☑ Not OK Rendah K-Hotel`,`Penemuan: ${finding}`,
      "REKOD TINDAKAN PEMBETULAN","Bil. Item / Penemuan Tindakan Pembetulan PIC Tarikh Aduan Tarikh Siap Verification","Tiada"];
    const parsed=parseCheckoutPdfPages([page(1,lines)]);
    expect(parsed.blockingErrors).toEqual([]);
    expect(parsed.rooms[0].defects[0]).toMatchObject({description:"",originalFinding:finding,needsReview:true});
  });

  it("blocks an invalid header rather than deriving the room from the report filename", () => {
    expect(parseCheckoutPdfPages(pm(lines=>lines.map(text=>text.replace("B204 Kapasiti","A204 Kapasiti")))).blockingErrors.join(" ")).toContain("Block / Level / Room");
  });
});
