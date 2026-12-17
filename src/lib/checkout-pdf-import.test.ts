import { describe, expect, it } from "vitest";
import { canonicalCheckoutPdfDescription, canonicalCheckoutPdfRoom, checkoutPdfDefectTitle, checkoutPdfGeneratedTitle, checkoutPdfPhotoCaption, checkoutPdfRoomSchema, isCheckoutPdfPlaceholderTitle } from "./checkout-pdf-import";
import { checkoutPdfConfirmedFindingRecords, getCheckoutPdfConfirmedFinding, CHECKOUT_PDF_UNCONFIRMED_PM_NOTE } from "./checkout-pdf-confirmed-findings";

const room = () => ({ blockId: 1, blockCode: "A", roomNo: "A103", filename: "report.pdf", fileHash: "a".repeat(64),
  defects: [{ sourceId: "DF-2026-0072", originalItem: "Kebersihan Dinding", originalFinding: "Cat terkopek Dinding kulat",
    sourceStatus: "Baru", description: "Wall moldy and paint peeling", title: "Wall moldy and paint peeling A103",
    reportedDate: "2026-11-04", pageNumber: 2, photos: [] }] });

describe("PDF intake validation", () => {
  it.each(["PM-2026-0405-ITEM-2", "PM-2026-0405-NOTE-1"])("preserves PM finding identity %s and its original inspection reference", sourceId => {
    const value = room();
    const defect = { ...value.defects[0], sourceId, inspectionId: "PM-2026-0405",
      originalFinding: sourceId.includes("-NOTE-") ? "almari berkulat" : "kulat" };
    const result = checkoutPdfRoomSchema.parse({ ...value, defects: [defect] });
    expect(result.defects[0]).toMatchObject(defect);
    expect(checkoutPdfRoomSchema.safeParse({ ...value, defects: [{ ...defect, inspectionId: "PM-2026-0406" }] }).success).toBe(false);
    expect(checkoutPdfRoomSchema.safeParse({ ...value, defects: [{ ...defect, inspectionId: undefined }] }).success).toBe(false);
  });
  it.each(["PM-2026-0405", "PM-2026-0405-ITEM-0", "PM-2026-0405-NOTE-01", "PM-2026-0405-OTHER-1"])("rejects an invalid PM finding identity %s", sourceId => {
    const value = room();
    expect(checkoutPdfRoomSchema.safeParse({ ...value, defects: [{ ...value.defects[0], sourceId,
      inspectionId: "PM-2026-0405" }] }).success).toBe(false);
  });

  it("requires explicit paired room ID + exact ready timestamp and one dated PM report for reinspection", () => {
    const value = room();
    const defect = { ...value.defects[0], sourceId:"PM-2026-0405-ITEM-2", inspectionId:"PM-2026-0405", reportedDate:"2025-12-14" };
    const id = "00000000-0000-4000-8000-000000000123", ready = "2025-12-07T08:30:18.970678+00:00";
    const candidate = {...value,defects:[defect],reinspectRoomId:id,reinspectReadyAt:ready};
    expect(checkoutPdfRoomSchema.parse(candidate)).toMatchObject({reinspectRoomId:id,reinspectReadyAt:ready});
    for(const invalid of [
      {...candidate,reinspectReadyAt:undefined}, {...candidate,reinspectRoomId:undefined},
      {...candidate,reinspectReadyAt:"2025-12-07"}, {...candidate,defects:[{...defect,reportedDate:undefined}]},
      {...candidate,defects:[{...defect,reportedDate:"2025-02-30"}]}, {...candidate,defects:value.defects},
      {...candidate,defects:[defect,{...defect,sourceId:"PM-2026-0406-ITEM-3",inspectionId:"PM-2026-0406"}]},
      {...candidate,defects:[defect,{...defect,sourceId:"PM-2026-0405-ITEM-3",reportedDate:"2025-12-15"}]},
    ]) expect(checkoutPdfRoomSchema.safeParse(invalid).success).toBe(false);
  });
  it("retains the reviewed B202 note as an original UTMSPACE furniture reference instead of assigning KLG repair", () => {
    const value = room();
    const defect = { ...value.defects[0], sourceId: "PM-2026-0405-NOTE-1", inspectionId: "PM-2026-0405",
      originalItem: "Almari", originalFinding: "almari berkulat", sourceStatus: "Catatan [Semakan pembetulan]",
      description: "Wardrobe moldy", title: "Wardrobe moldy B202" };
    expect(checkoutPdfRoomSchema.parse({ ...value, blockId: 2, blockCode: "B", roomNo:"B202",
      defects: [defect] }).defects[0]).toMatchObject({ ...defect, work_scope: "utmspace_reference",
      ownership_snapshot: { item:"Wardrobe", klgQuantity:0, utmspaceQuantity:2 } });
  });
  it("derives UTM SPACE reference scope from the original item and preserves every source row and photo", () => {
    const original = room(); original.defects[0].originalItem = "Inventori: Almari pakaian";
    original.defects[0].description = "Wardrobe moldy"; original.defects[0].title = "Wardrobe moldy A103";
    const photo = { label: "before", sourcePage: 2, type: "image/jpeg", size: 100 };
    const input = { ...original, defects: [{ ...original.defects[0], photos: [photo], work_scope: "maintenance" }] };
    const saved = checkoutPdfRoomSchema.parse(input);
    expect(saved.defects).toHaveLength(1);
    expect(saved.defects[0]).toMatchObject({ description: "Wardrobe moldy", work_scope: "utmspace_reference", originalItem: "Inventori: Almari pakaian", photos: [photo], ownership_snapshot: { item: "Wardrobe", status: "utmspace", klgQuantity: 0, utmspaceQuantity: 2 } });
    expect(input.defects[0].work_scope).toBe("maintenance");
  });
  it("keeps cleaning first and does not hide KLG, mixed or unrecorded furniture behind a supplied scope", () => {
    const clean = room(); clean.defects[0].originalItem = "Almari"; clean.defects[0].description = "Wardrobe dirty";
    expect(checkoutPdfRoomSchema.parse(clean).defects[0]).toMatchObject({ work_scope: "housekeeping", ownership_snapshot: { status: "utmspace" } });
    for (const [roomNo, originalItem, expectedOwner] of [["A104", "Almari", "klg"], ["A103", "Rak buku", "mixed"], ["A103", "Meja", "unknown"]]) {
      const input = room(); input.roomNo = roomNo; input.defects[0].originalItem = originalItem;
      const saved = checkoutPdfRoomSchema.parse({ ...input, defects: [{ ...input.defects[0], work_scope: "utmspace_reference" }] });
      expect(saved.defects[0]).toMatchObject({ work_scope: "maintenance", ownership_snapshot: { status: expectedOwner } });
    }
  });
  it.each([
    ["Ceiling spider net", "Cobwebs on ceiling"],
    ["COBWEBS ON CEILING", "Cobwebs on ceiling"],
    ["Ceiling cobwebs", "Cobwebs on ceiling"],
    ["Ceiling cobwebs present", "Cobwebs on ceiling"],
    ["Siling bersawang", "Cobwebs on ceiling"],
    ["Air slow", "Low water pressure"],
    ["Ceiling dirty", "Ceiling moldy"],
    ["CEILING\t DIRTY!", "Ceiling moldy"],
    ["Wall dirty", "Wall stain"],
    ["wall   dirty.", "Wall stain"],
  ])("canonicalizes the confirmed English wording %s at the save boundary", (description, expected) => {
    const original = room(); original.defects[0].description = description;
    original.defects[0].title = checkoutPdfGeneratedTitle(description, original.roomNo).toLowerCase();
    const saved = checkoutPdfRoomSchema.parse(original);
    expect(saved.defects[0]).toMatchObject({ description: expected, title: `${expected} A103`, originalFinding: "Cat terkopek Dinding kulat" });
    expect(original.defects[0].description).toBe(description);
  });
  it("canonicalizes exact English wording while retaining a meaningful custom title", () => {
    const original = room(); original.defects[0].description = "Ceiling dirty";
    original.defects[0].title = "Inspect above the bed A103";
    expect(checkoutPdfRoomSchema.parse(original).defects[0]).toMatchObject({ description: "Ceiling moldy", title: "Inspect above the bed A103" });
    original.defects[0].title = "English translation required A103";
    expect(checkoutPdfRoomSchema.parse(original).defects[0].title).toBe("Ceiling moldy A103");
  });
  it.each(["Wall dirty and paint peeling", "Ceiling dirty and leaking", "Wall dirty near wardrobe", "Door dirty", "Wall dirty A103"])("preserves the custom or compound description %s", description => {
    const original = room(); original.defects[0].description = description;
    expect(canonicalCheckoutPdfDescription(description)).toBe(description);
    expect(checkoutPdfRoomSchema.parse(original).defects[0].description).toBe(description);
  });
  it("accepts ISO report dates and retains both findings without requiring a photo", () => {
    expect(checkoutPdfRoomSchema.parse(room()).defects[0]).toMatchObject({
      reportedDate: "2026-11-04", originalFinding: "Cat terkopek Dinding kulat", photos: [],
    });
  });
  it("replaces a stale placeholder on older browser submissions using the saved user description", () => {
    const original = room();
    original.roomNo = "B510"; original.blockCode = "B"; original.blockId = 2;
    original.defects[0].title = "English translation required B510";
    original.defects[0].description = "wall stain\nnear window";
    const saved = checkoutPdfRoomSchema.parse(original);
    expect(saved.defects[0]).toMatchObject({ title: "wall stain near window B510", description: "wall stain\nnear window", originalFinding: "Cat terkopek Dinding kulat" });
    expect(original.defects[0].title).toBe("English translation required B510");
  });
  it("keeps a meaningful custom title and still rejects blank titles or descriptions", () => {
    const custom = room(); custom.defects[0].title = "Left side wall below window A103";
    expect(checkoutPdfRoomSchema.parse(custom).defects[0].title).toBe(custom.defects[0].title);
    expect(checkoutPdfRoomSchema.safeParse({ ...room(), defects: [{ ...room().defects[0], title: " " }] }).success).toBe(false);
    expect(checkoutPdfRoomSchema.safeParse({ ...room(), defects: [{ ...room().defects[0], title: "English translation required A103", description: " " }] }).success).toBe(false);
  });
  it("caps generated titles while preserving the full saved description and canonical room suffix", () => {
    const original = room(); original.defects[0].title = "English translation required A103";
    original.defects[0].description = "wall stain ".repeat(100).trim();
    const saved = checkoutPdfRoomSchema.parse(original);
    expect(saved.defects[0].title.length).toBeLessThanOrEqual(240);
    expect(saved.defects[0].title).toMatch(/ A103$/);
    expect(saved.defects[0].description).toBe(original.defects[0].description);
    expect(checkoutPdfGeneratedTitle("  Poor\n ventilation  ", "b-510")).toBe("Poor ventilation B510");
  });
  it("does not repeat the same room already entered in the description, including its spacing and hyphen aliases", () => {
    for (const description of ["Wall stain B510", "Wall stain b 510", "Wall stain\nB-510"]) {
      const original = room(); original.roomNo = "B510"; original.blockCode = "B"; original.blockId = 2;
      original.defects[0].description = description; original.defects[0].title = "English translation required B510";
      const saved = checkoutPdfRoomSchema.parse(original);
      expect(saved.defects[0]).toMatchObject({ title: "Wall stain B510", description });
      expect(checkoutPdfGeneratedTitle(description, "B510")).toBe("Wall stain B510");
    }
    expect(checkoutPdfGeneratedTitle("Wall stain B511", "B510")).toBe("Wall stain B511 B510");
  });
  it("blocks a mismatched block, duplicate reference and unknown photo format", () => {
    expect(checkoutPdfRoomSchema.safeParse({ ...room(), blockCode: "B" }).success).toBe(false);
    const duplicate = room(); duplicate.defects.push(duplicate.defects[0]);
    expect(checkoutPdfRoomSchema.safeParse(duplicate).success).toBe(false);
    const unsupported = room();
    expect(checkoutPdfRoomSchema.safeParse({ ...unsupported, defects: [{ ...unsupported.defects[0], photos: [
      { label: "before", sourcePage: 2, type: "application/pdf", size: 100 },
    ] }] }).success).toBe(false);
  });
  it("normalizes saved room aliases without merging a different block", () => {
    expect(["103", "A103", "A-103"].map(value => canonicalCheckoutPdfRoom(value, "A"))).toEqual(["A103", "A103", "A103"]);
    expect(canonicalCheckoutPdfRoom("B103", "A")).not.toBe("A103");
  });
  it("identifies source After evidence without presenting it as completed work", () => {
    const caption = checkoutPdfPhotoCaption({ kind: "inspection", utmspace_pdf_source: {
      title: "Wall paint peeling A207", sourceId: "DF-2026-0321", label: "after", sourcePage: 14,
    } });
    expect(caption).toContain("After (UTMSPACE report)");
    expect(caption).toContain("Wall paint peeling A207");
    expect(caption).not.toMatch(/complet|rectified/i);
    expect(checkoutPdfPhotoCaption({ kind: "completion" })).toBe("completion");
  });
});

describe("saved PDF defect titles", () => {
  it.each(["wall stain", "Poor ventilation"])("shows Kevin's saved %s instead of the old B510 review placeholder", description => {
    const source = Object.freeze({ title: "English translation required B510", description, originalFinding: "bersihkan", sourceId: "DF-2026-0811" });
    const defect = Object.freeze({ description, utmspace_pdf_source: source });
    expect(checkoutPdfDefectTitle(defect)).toBe(description);
    expect(source.title).toBe("English translation required B510");
    expect(source.originalFinding).toBe("bersihkan");
  });

  it.each([undefined, null, "", " \t", "English translation required", " english   TRANSLATION required b-510! "])("recognises only a missing or generated review title (%s)", title => {
    expect(isCheckoutPdfPlaceholderTitle(title)).toBe(true);
    expect(checkoutPdfDefectTitle({ description: "  wall stain  ", utmspace_pdf_source: { title, description: "Old source wording" } })).toBe("  wall stain  ");
  });

  it("preserves meaningful manually edited titles and does not reinterpret the user's wording", () => {
    const title = "Study table light — left side B510";
    expect(isCheckoutPdfPlaceholderTitle(title)).toBe(false);
    expect(checkoutPdfDefectTitle({ description: "light broken", utmspace_pdf_source: { title, description: "Other saved wording" } })).toBe(title);
    expect(isCheckoutPdfPlaceholderTitle("English translation required for the furniture report")).toBe(false);
  });

  it("uses only saved descriptions when a meaningful title is absent", () => {
    expect(checkoutPdfDefectTitle({ utmspace_pdf_source: { title: "English translation required A103", description: "Fan dirty" } })).toBe("Fan dirty");
    expect(checkoutPdfDefectTitle({ description: "Sink dirty", utmspace_pdf_source: [] })).toBe("Sink dirty");
    expect(checkoutPdfDefectTitle({ description: "English translation required B510", utmspace_pdf_source: { title: "English translation required B510" } })).toBe("");
    expect(checkoutPdfDefectTitle({ description: {}, utmspace_pdf_source: { title: 42, description: null } })).toBe("");
  });

  it.each(["before", "after", "recheck"])("keeps %s photo provenance while suppressing its stale placeholder title", label => {
    const source = Object.freeze({ title: "English translation required B510", description: "Poor ventilation", sourceId: "DF-2026-0812", label, sourcePage: 117 });
    const caption = checkoutPdfPhotoCaption({ kind: "inspection", utmspace_pdf_source: source });
    expect(caption).toBe(`Poor ventilation · ${label === "before" ? "Before" : label === "after" ? "After" : "Recheck"} (UTMSPACE report) · PDF page 117`);
    expect(caption).not.toMatch(/English translation required|completed|rectified/i);
    expect(source.title).toBe("English translation required B510");
  });

  it("falls back to the photo's own source reference when older photo metadata has no description", () => {
    expect(checkoutPdfPhotoCaption({ kind: "inspection", utmspace_pdf_source: { title: "English translation required B510", sourceId: "DF-2026-0812", label: "before", sourcePage: 117 } })).toBe("DF-2026-0812 · Before (UTMSPACE report) · PDF page 117");
    expect(checkoutPdfPhotoCaption({ kind: "inspection", utmspace_pdf_source: { title: " ", label: "after" } })).toBe("After (UTMSPACE report)");
  });
});

describe("bulk PM review boundaries", () => {
  const pm = () => {
    const original = room();
    return { ...original, defects: [{ ...original.defects[0], sourceId: "PM-2026-0405-ITEM-5", inspectionId: "PM-2026-0405",
      originalItem: "Meja", originalFinding: "Rosak", originalAction: "Tanggungjawab (PM): UTMSPACE",
      pmSourceResponsibility: "UTMSPACE" as const, title: "Table damaged A103", description: "Table damaged" }] };
  };
  it("blocks unproved UTM SPACE repairs even after an English edit or dropped responsibility field", () => {
    const value = pm(), defect = value.defects[0];
    expect(checkoutPdfRoomSchema.safeParse(value).success).toBe(false);
    expect(checkoutPdfRoomSchema.safeParse({ ...value, defects: [{ ...defect, description: "Table dirty" }] }).success).toBe(false);
    expect(checkoutPdfRoomSchema.safeParse({ ...value, defects: [{ ...defect, pmSourceResponsibility: undefined }] }).success).toBe(false);
    expect(checkoutPdfRoomSchema.safeParse({ ...value, defects: [{ ...defect, pmSourceResponsibility: "K-Hotel" }] }).success).toBe(false);
  });
  it("preserves proven UTM references, exact ordinary cleaning and independent source ownership", () => {
    const value = pm(), defect = value.defects[0];
    const catalogue = checkoutPdfRoomSchema.parse({ ...value, defects: [{ ...defect, originalItem: "Almari", originalFinding: "Kulat", description: "Wardrobe moldy" }] });
    expect(catalogue.defects[0]).toMatchObject({ work_scope: "utmspace_reference", pmSourceResponsibility:"UTMSPACE" });
    const clean = checkoutPdfRoomSchema.parse({ ...value, defects: [{ ...defect, originalFinding: "Kotor", description: "Table dirty" }] });
    expect(clean.defects[0]).toMatchObject({ work_scope: "housekeeping", pmSourceResponsibility: "UTMSPACE" });
  });
  it("rejects unconfirmed source notes even without their diagnostic flag", () => {
    const value = pm();
    const item = { ...value.defects[0], sourceId: "PM-2026-0405-NOTE-1", originalFinding: "Holder tingkap tiada",
      originalItem: "Tingkap", description: "Window holder missing", title: "Window holder missing A103", importBlockReason: "Review only" };
    expect(checkoutPdfRoomSchema.safeParse({ ...value, defects: [item] }).success).toBe(false);
    expect(checkoutPdfRoomSchema.safeParse({ ...value, defects: [{ ...item, importBlockReason: undefined }] }).success).toBe(false);
  });
});

describe("17 Dec confirmed exact outstanding PM findings", () => {
  function approved(record: typeof checkoutPdfConfirmedFindingRecords[number]) {
    const correction = record.correctionId ? {
      sourceId: record.correctionId, reportedDate: "2026-12-15", sourceStatus: "Baru" as const, pageNumber: 3, y: 50,
    } : undefined;
    const source = {
      sourceId: record.sourceId, inspectionId: record.sourceId.split(/-(?:ITEM|NOTE)-/)[0],
      originalItem: record.item, originalFinding: record.finding, reportedDate: "2026-12-15",
      originalAction: record.originalOwner ? `Tanggungjawab (PM): ${record.originalOwner}` : undefined,
      pmSourceResponsibility: record.originalOwner ?? undefined,
      sourceStatus: record.sourceId.includes("-NOTE-") ? "Catatan [Semakan pembetulan]" : "Not OK",
      pmCorrectionReference: correction,
      conflictingDetails: correction ? [{ originalItem: record.item, originalFinding: record.finding,
        originalAction: `Source DF: ${correction.sourceId} · PIC: (blank) · Tarikh Aduan: 2026-12-15 · Tarikh Siap: -`,
        sourceStatus: "Baru", pageNumber: 3, y: 50 }] : undefined,
      description: record.description, title: `${record.description} ${record.roomNo}`, pageNumber: 1,
      photos: Array.from({ length: record.expectedPhotos }, () => ({ label:"before" as const, sourcePage:4, type:"image/jpeg" as const, size:100 })),
    };
    return { ...room(), roomNo: record.roomNo, defects: [source] };
  }
  it.each(checkoutPdfConfirmedFindingRecords)("retains exact original source and derives confirmed $scope for $sourceId", record => {
    const input = approved(record);
    const result = checkoutPdfRoomSchema.parse(input).defects[0];
    expect(result).toMatchObject({
      ...input.defects[0], work_scope: record.scope,
      confirmedResponsibility: { decision:"kevin-2026-12-17-pending-pm", scope:record.scope,
        approvedBy:"Kevin", confirmedDate:"2026-12-17", originalResponsibility:record.originalOwner },
    });
    const original = input.defects[0];
    for (const altered of [
      { ...original, originalItem: "Different item" }, { ...original, originalFinding: original.originalFinding+" damage" },
      { ...original, reportedDate:"2026-12-16" }, { ...original, inspectionId:"PM-2026-0001" },
      { ...original, sourceStatus:"Done" },
      { ...original, pmSourceResponsibility: original.pmSourceResponsibility === "UTMSPACE" ? "K-Hotel" : "UTMSPACE" },
      { ...original, originalAction: "Tanggungjawab (PM): Mixed" },
      { ...original, pmCorrectionReference: original.pmCorrectionReference ? { ...original.pmCorrectionReference, sourceId:"DF-2026-0001" } : { sourceId:"DF-2026-0001", reportedDate:"2026-12-15", sourceStatus:"Baru", pageNumber:3, y:50 } },
    ]) expect(checkoutPdfRoomSchema.safeParse({ ...input, defects:[altered] }).success).toBe(false);
    expect(checkoutPdfRoomSchema.safeParse({ ...input, roomNo:"A999" }).success).toBe(false);
    expect(checkoutPdfRoomSchema.safeParse({ ...input, defects:[{ ...original, description:"Table dirty" }] }).success).toBe(false);
    expect(checkoutPdfRoomSchema.safeParse({ ...input, defects:[{ ...original, importBlockReason:"Different source validation failure" }] }).success).toBe(false);
    const wrongPhotos = original.photos.length ? [] : [{label:"before",sourcePage:1,type:"image/jpeg",size:100}];
    expect(checkoutPdfRoomSchema.safeParse({ ...input, defects:[{ ...original, photos:wrongPhotos }] }).success).toBe(false);
    if (original.photos.length) expect(checkoutPdfRoomSchema.safeParse({ ...input, defects:[{ ...original, photos:[{...original.photos[0],label:"after"}] }] }).success).toBe(false);
  });
  it("clears only the obsolete diagnostic on exact reviewed notes and keeps new notes blocked", () => {
    for (const record of checkoutPdfConfirmedFindingRecords.filter(record => record.sourceId.includes("-NOTE-"))) {
      const input = approved(record);
      expect(checkoutPdfRoomSchema.safeParse({ ...input, defects:[{...input.defects[0],importBlockReason:CHECKOUT_PDF_UNCONFIRMED_PM_NOTE}] }).success).toBe(true);
      expect(checkoutPdfRoomSchema.safeParse({ ...input, defects:[{...input.defects[0],sourceId:record.sourceId.replace("NOTE-1","NOTE-2"),importBlockReason:CHECKOUT_PDF_UNCONFIRMED_PM_NOTE}] }).success).toBe(false);
    }
  });
  it("does not grant general cleaning by copying the confirmation marker to another source", () => {
    const reference = checkoutPdfConfirmedFindingRecords.find(record => record.sourceId === "PM-2026-0491-ITEM-24")!;
    const input = approved(reference);
    const original = input.defects[0];
    const confirmed = getCheckoutPdfConfirmedFinding("A", reference.roomNo, original)!;
    const altered = { ...original, sourceId:"PM-2026-0500-ITEM-24", inspectionId:"PM-2026-0500",
      confirmedResponsibility:confirmed.confirmedResponsibility, work_scope:"housekeeping" };
    expect(getCheckoutPdfConfirmedFinding("A", reference.roomNo, altered)).toBeUndefined();
    expect(checkoutPdfRoomSchema.safeParse({ ...input, defects:[altered] }).success).toBe(false);
  });
});
