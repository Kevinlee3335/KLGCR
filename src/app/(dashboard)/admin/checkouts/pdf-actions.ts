"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { mapCheckoutPhotos } from "@/lib/checkout-photo-uploads";
import { isRepairDefect } from "@/lib/checkouts";
import {
  canonicalCheckoutPdfRoom, checkoutPdfReinspectionReport, checkoutPdfRoomPreviewSchema, checkoutPdfRoomSchema,
  type CheckoutPdfRoomInput, type CheckoutPdfUploadedPhoto,
} from "@/lib/checkout-pdf-import";
import { bulkAssignCheckouts } from "./actions";
import { getCheckoutPdfConfirmedFinding } from "@/lib/checkout-pdf-confirmed-findings";

type ValidatedPdfRoom = ReturnType<typeof checkoutPdfRoomPreviewSchema.parse>;
type ReinspectionCandidate = { roomId: string; readyAt: string; referenceNo: string };
type AppendCandidate = { appendRoomId: string; alreadySavedSourceIds: string[] };
type ReinspectionResult = ReinspectionCandidate | AppendCandidate | { candidate: null } | { blockedReason: string } | { error: string };
const mytDate = (date: Date) => new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** Real DF action register aliases are source evidence, not a second defect.
 * Block overlapping existing work without changing its saved PM/DF identity. */
async function checkCorrectionSourceConflicts(db: Awaited<ReturnType<typeof createClient>>, room: ValidatedPdfRoom) {
  const roomPrefix = `${room.blockCode}:${room.roomNo}:`;
  const aliases = room.defects.flatMap(defect => defect.pmCorrectionReference ? [defect.pmCorrectionReference.sourceId] : []);
  const directDfIds = room.defects.filter(defect => defect.sourceId.startsWith("DF-")).map(defect => defect.sourceId);
  const referenceIds = [...new Set([...aliases, ...directDfIds])];
  if (!referenceIds.length) return null;
  const [dfRows, pmRows] = await Promise.all([
    aliases.length ? db.from("checkout_defects").select("utmspace_source_key").in("utmspace_source_key", aliases.map(id => roomPrefix + id))
      : Promise.resolve({ data: [], error: null }),
    db.from("checkout_defects").select("utmspace_source_key").in("utmspace_pdf_source->pmCorrectionReference->>sourceId", referenceIds),
  ]);
  const failure = dfRows.error || pmRows.error;
  if (failure) return { error: failure.message };
  const existing = new Set(room.defects.map(defect => roomPrefix + defect.sourceId));
  if (dfRows.data?.length || pmRows.data?.some(defect => !defect.utmspace_source_key || !existing.has(defect.utmspace_source_key))) {
    return { blockedReason: "An original DF action register reference already has a saved defect record. Existing work must not be created again." };
  }
  return null;
}

// The only append targets are the four reviewed current-batch rooms. No other
// import can add to an existing room; the transaction independently locks and
// rechecks the same source set, room identity, stage and original evidence.
const confirmedBatchId = "0df540af-aa11-4e3d-bc56-3ff55b2327aa";
const confirmedAppendTargets: Record<string, { id: string; inspection: string; prior: number[]; pending: number[] }> = {
  A220: { id: "e006c29b-c3ba-4e9a-8172-85097b6c9f48", inspection: "PM-2026-0491", prior: [1,5,6,14,15], pending: [24] },
  A714: { id: "e05fb736-395d-410b-8413-d168cbc80ea1", inspection: "PM-2026-0437", prior: [1,2,3,4,6,10,15,16], pending: [24] },
  A809: { id: "5ded628f-1e04-4d3f-8498-355c53743bc1", inspection: "PM-2026-0428", prior: [1,2,3,12], pending: [24] },
  A816: { id: "8766341f-d715-4694-87e3-2939de3519ed", inspection: "PM-2026-0427", prior: [1,2,4,15,16,23], pending: [21,25,26] },
};
const sourceSetMatches = (left: string[], right: string[]) => left.length === right.length && left.every(value => right.includes(value));
function isOriginalSourceMatch(saved: unknown, source: ValidatedPdfRoom["defects"][number]) {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return false;
  const row = saved as Record<string, unknown>;
  const normalized = (value: unknown) => typeof value === "string" ? value.trim().replace(/\s+/g, " ").toLowerCase() : "";
  const prior = row.pmCorrectionReference && typeof row.pmCorrectionReference === "object" && !Array.isArray(row.pmCorrectionReference)
    ? row.pmCorrectionReference as Record<string, unknown> : {};
  return row.sourceId === source.sourceId && row.inspectionId === source.inspectionId
    && row.reportedDate === source.reportedDate && row.sourceStatus === source.sourceStatus
    && normalized(row.originalItem) === normalized(source.originalItem) && normalized(row.originalFinding) === normalized(source.originalFinding)
    && normalized(row.originalAction) === normalized(source.originalAction)
    && row.pmSourceResponsibility === source.pmSourceResponsibility
    && prior.sourceId === source.pmCorrectionReference?.sourceId
    && prior.reportedDate === source.pmCorrectionReference?.reportedDate
    && prior.sourceStatus === source.pmCorrectionReference?.sourceStatus
    && prior.pic === source.pmCorrectionReference?.pic;
}
async function findConfirmedAppendCandidate(db: Awaited<ReturnType<typeof createClient>>, room: ValidatedPdfRoom,
  mode: "preview" | "write"): Promise<AppendCandidate | { error: string } | null> {
  if (room.blockCode !== "A" || room.reinspectRoomId || room.reinspectReadyAt) return null;
  const target = confirmedAppendTargets[room.roomNo];
  if (!target) return null;
  const priorIds = target.prior.map(item => `${target.inspection}-ITEM-${item}`);
  const pendingIds = target.pending.map(item => `${target.inspection}-ITEM-${item}`);
  const ids = room.defects.map(defect => defect.sourceId);
  const incomingPending = room.defects.filter(defect => pendingIds.includes(defect.sourceId));
  if (!sourceSetMatches(ids, mode === "preview" ? [...priorIds,...pendingIds] : pendingIds)
      || !incomingPending.every(defect => getCheckoutPdfConfirmedFinding(room.blockCode, room.roomNo, defect))) return null;

  const [rooms, batch, sources] = await Promise.all([
    db.from("checkout_rooms").select("id,room_no,status,batch_id,ready_at,cleaner_id")
      .eq("block_id", room.blockId).is("deleted_at", null).is("batch_archived_at", null),
    db.from("checkout_batches").select("id").eq("id", confirmedBatchId).eq("state", "active").maybeSingle(),
    db.from("checkout_defects").select("checkout_room_id,source,utmspace_source_id,utmspace_source_key,utmspace_pdf_source")
      .eq("checkout_room_id", target.id),
  ]);
  const failure = rooms.error || batch.error || sources.error;
  if (failure) return { error: failure.message };
  const matches = (rooms.data || []).filter(row => canonicalCheckoutPdfRoom(row.room_no, room.blockCode) === room.roomNo);
  const existing = matches[0];
  if (!batch.data || matches.length !== 1 || existing?.id !== target.id || existing.batch_id !== confirmedBatchId) {
    return { error: "The confirmed pending PM room is no longer the reviewed current-batch room." };
  }
  const family = (sources.data || []).filter(row => {
    const metadata = row.utmspace_pdf_source;
    return row.source === "utmspace" && metadata && typeof metadata === "object" && !Array.isArray(metadata)
      && metadata.inspectionId === target.inspection && metadata.reportedDate === "2026-12-15"
      && row.utmspace_source_key === `${room.blockCode}:${room.roomNo}:${row.utmspace_source_id}`;
  });
  const saved = family.map(row => row.utmspace_source_id).filter((id): id is string => typeof id === "string");
  if (!sourceSetMatches(saved, priorIds)) {
    if (sourceSetMatches(saved, [...priorIds,...pendingIds])) {
      // No special preview if the complete report has already been saved;
      // the ordinary no-write exact-source duplicate guard will take precedence.
      return mode === "preview" ? null : { appendRoomId: target.id, alreadySavedSourceIds: saved };
    }
    return { error: "The earlier saved PM source family changed. Review the existing room before appending." };
  }
  if (!["rectification","second_inspection"].includes(existing.status) || existing.ready_at || existing.cleaner_id) {
    return { error: "The confirmed pending PM room is no longer eligible in its reviewed pre-cleaning stage." };
  }
  if (mode === "preview" && priorIds.some(id => {
    const existingSource = family.find(row => row.utmspace_source_id === id);
    const incoming = room.defects.find(defect => defect.sourceId === id);
    return !existingSource || !incoming || !isOriginalSourceMatch(existingSource.utmspace_pdf_source, incoming);
  })) return { error: "The saved source findings and uploaded original PM report do not match." };
  if (mode === "preview") {
    const conflict = await checkCorrectionSourceConflicts(db, room);
    if (conflict) return { error: conflict.error || conflict.blockedReason || "The uploaded correction sources conflict with saved records." };
  }
  return { appendRoomId: target.id, alreadySavedSourceIds: saved };
}

/** Read-only preview eligibility. The RPC rechecks the same state under its transaction lock. */
async function findReinspectionCandidate(db: Awaited<ReturnType<typeof createClient>>, room: ValidatedPdfRoom): Promise<ReinspectionResult> {
  const report = checkoutPdfReinspectionReport(room.defects);
  if (!report) return { candidate: null };
  const aliasConflict = await checkCorrectionSourceConflicts(db, room);
  if (aliasConflict) return aliasConflict;
  const { data: imported, error: sourceError } = await db.from("checkout_defects")
    .select("utmspace_source_key").in("utmspace_source_key", room.defects.map(defect => `${room.blockCode}:${room.roomNo}:${defect.sourceId}`));
  if (sourceError) return { error: sourceError.message };
  if (imported?.length) return { candidate: null };
  const { data: rows, error: roomError } = await db.from("checkout_rooms")
    .select("id,room_no,reference_no,status,ready_at,batch_id")
    .eq("block_id", room.blockId).is("deleted_at", null).is("batch_archived_at", null);
  if (roomError) return { error: roomError.message };
  const matches = (rows || []).filter(row => canonicalCheckoutPdfRoom(row.room_no, room.blockCode) === room.roomNo);
  if (matches.length > 1) return { error: "Multiple current records match this room. Review before reopening." };
  const existing = matches[0];
  if (!existing || existing.status !== "ready_for_occupancy" || !existing.ready_at || !existing.batch_id) return { candidate: null };
  const ready = new Date(existing.ready_at);
  if (!Number.isFinite(ready.getTime()) || report.reportedDate <= mytDate(ready) || report.reportedDate > mytDate(new Date())) return { candidate: null };
  const [batch, defects, painting] = await Promise.all([
    db.from("checkout_batches").select("id").eq("id", existing.batch_id).eq("state", "active").maybeSingle(),
    db.from("checkout_defects").select("description,status,work_scope,utmspace_pdf_source").eq("checkout_room_id", existing.id),
    db.from("checkout_paint_tasks").select("status").eq("checkout_room_id", existing.id),
  ]);
  const failure = batch.error || defects.error || painting.error;
  if (failure) return { error: failure.message };
  if (!batch.data || (defects.data || []).some(d => {
    const provenance = d.utmspace_pdf_source;
    return (d.status !== "rectified" && isRepairDefect(d))
      || (provenance && typeof provenance === "object" && !Array.isArray(provenance) && provenance.inspectionId === report.inspectionId);
  }) || (painting.data || []).some(t => t.status === "assigned" || t.status === "in_progress")) return { candidate: null };
  return { roomId: existing.id as string, readyAt: existing.ready_at as string, referenceNo: String(existing.reference_no || room.roomNo) };
}

export async function getCheckoutPdfReinspectionCandidate(input: CheckoutPdfRoomInput): Promise<ReinspectionResult> {
  await requireRole(["admin"]);
  // This is only a database lookup. Keep untranslated or review-only source
  // items visible and defer their import restrictions to both write actions.
  const validation = checkoutPdfRoomPreviewSchema.safeParse(input);
  if (!validation.success) return { error: validation.error.issues[0]?.message || "Check the PDF room details." };
  const room = validation.data;
  const db = await createClient();
  const { data: block, error: blockError } = await db.from("blocks").select("id,code").eq("id", room.blockId).eq("code", room.blockCode).maybeSingle();
  if (blockError || !block) return { error: blockError?.message || "Select the matching Block A or B." };
  const append = await findConfirmedAppendCandidate(db, room, "preview");
  if (append) return append;
  return findReinspectionCandidate(db, room);
}

/** Signed staging uploads do not create a room or an assignment. */
export async function prepareCheckoutPdfRoom(input: CheckoutPdfRoomInput) {
  const actor = await requireRole(["admin"]);
  const validation = checkoutPdfRoomSchema.safeParse(input);
  if (!validation.success) return { error: validation.error.issues[0]?.message || "Check the PDF room details." };
  const room = validation.data;
  const db = await createClient();
  const { data: block, error: blockError } = await db.from("blocks").select("id,code")
    .eq("id", room.blockId).eq("code", room.blockCode).maybeSingle();
  if (blockError || !block) return { error: blockError?.message || "Select the matching Block A or B." };

  const aliasConflict = await checkCorrectionSourceConflicts(db, room);
  if (aliasConflict) return { error: aliasConflict.error || aliasConflict.blockedReason };
  const { data: imported, error: sourceError } = await db.from("checkout_defects")
    .select("utmspace_source_key,checkout_room_id").in("utmspace_source_key", room.defects.map(defect => `${room.blockCode}:${room.roomNo}:${defect.sourceId}`));
  if (sourceError) return { error: sourceError.message };
  if (imported?.length) {
    const ids = new Set(imported.map(row => row.checkout_room_id));
    if (imported.length !== room.defects.length || ids.size !== 1
        || (room.reinspectRoomId && !ids.has(room.reinspectRoomId))) {
      return { error: "Some of these UTMSPACE references were imported before. Review the existing records before adding this room." };
    }
    const append = await findConfirmedAppendCandidate(db, room, "write");
    if (append && "error" in append) return append;
    if (append && imported[0].checkout_room_id !== append.appendRoomId) return { error: "The saved pending source references belong to a different room." };
    return { skipped: true as const, roomId: imported[0].checkout_room_id as string,
      reason: "These UTMSPACE defects were already imported; the existing record was retained.",
      ...(append ? { alreadySavedSourceIds: append.alreadySavedSourceIds } : {}) };
  }
  const { data: current, error: roomError } = await db.from("checkout_rooms").select("id,room_no")
    .eq("block_id", room.blockId).is("deleted_at", null).is("batch_archived_at", null);
  if (roomError) return { error: roomError.message };
  const existing = current?.find(row => canonicalCheckoutPdfRoom(row.room_no, room.blockCode) === room.roomNo);
  if (room.reinspectRoomId) {
    const candidate = await findReinspectionCandidate(db, room);
    if ("error" in candidate) return candidate;
    if ("blockedReason" in candidate) return { error: candidate.blockedReason };
    if (!("roomId" in candidate) || candidate.roomId !== room.reinspectRoomId || candidate.readyAt !== room.reinspectReadyAt) {
      return { error: "The reviewed Ready room changed or is no longer eligible. Refresh and confirm reinspection again." };
    }
  } else if (existing) {
    const append = await findConfirmedAppendCandidate(db, room, "write");
    if (append && "error" in append) return append;
    if (!append) return { skipped: true as const, roomId: existing.id as string,
      reason: "This room already has a record in the current batch. Its saved defects and progress were retained." };
  }

  const importId = crypto.randomUUID();
  const photos = room.defects.flatMap(defect => defect.photos.map((photo, photoIndex) => ({ ...photo, sourceId: defect.sourceId, photoIndex })));
  try {
    const bucket = db.storage.from("checkout-evidence");
    const uploads = await mapCheckoutPhotos(photos, 4, async photo => {
      const extension = photo.type === "image/png" ? "png" : photo.type === "image/webp" ? "webp" : "jpg";
      const path = `pdf-import/${actor.id}/${importId}/${crypto.randomUUID()}.${extension}`;
      const { data, error } = await bucket.createSignedUploadUrl(path);
      if (error || !data?.token) throw new Error(error?.message || "Unable to prepare PDF photo uploads.");
      return { path, token: data.token, sourceId: photo.sourceId, photoIndex: photo.photoIndex };
    });
    return { importId, uploads };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : "Unable to prepare PDF photo uploads." };
  }
}

/** One database transaction saves the room, all its defects and its verified evidence. */
export async function finishCheckoutPdfRoom(input: CheckoutPdfRoomInput, importId: string, paths: CheckoutPdfUploadedPhoto[]) {
  const actor = await requireRole(["admin"]);
  const validation = checkoutPdfRoomSchema.safeParse(input);
  if (!validation.success) return { error: validation.error.issues[0]?.message || "Check the PDF room details." };
  if (typeof importId !== "string" || !/^[0-9a-f-]{36}$/i.test(importId) || !Array.isArray(paths)
    || paths.some(photo => !photo || typeof photo !== "object" || typeof photo.path !== "string"
      || typeof photo.sourceId !== "string" || !Number.isInteger(photo.photoIndex) || photo.photoIndex < 0)) {
    return { error: "Invalid PDF import. Please try again." };
  }
  const expected = validation.data.defects.flatMap(defect => defect.photos.map((_, photoIndex) => `${defect.sourceId}:${photoIndex}`));
  const prefix = `pdf-import/${actor.id}/${importId}/`;
  if (paths.length !== expected.length || new Set(paths.map(photo => photo.path)).size !== paths.length
    || new Set(paths.map(photo => `${photo.sourceId}:${photo.photoIndex}`)).size !== paths.length
    || paths.some(photo => !photo || typeof photo.path !== "string" || !photo.path.startsWith(prefix)
      || !/^[0-9a-f-]{36}\.(jpg|png|webp)$/i.test(photo.path.slice(prefix.length))
      || !expected.includes(`${photo.sourceId}:${photo.photoIndex}`))) {
    return { error: "All PDF photos must finish uploading to their matching defect before this room is saved." };
  }
  const db = await createClient();
  const aliasConflict = await checkCorrectionSourceConflicts(db, validation.data);
  if (aliasConflict) return { error: aliasConflict.error || aliasConflict.blockedReason };
  const append = await findConfirmedAppendCandidate(db, validation.data, "write");
  if (append && "error" in append) return append;
  const payload = append ? { ...validation.data, appendRoomId: append.appendRoomId } : validation.data;
  const { data, error } = await db.rpc("import_checkout_pdf_room", {
    p_room: payload, p_import_id: importId, p_photos: paths,
  });
  if (error) return { error: error.message };
  if (!data || typeof data.roomId !== "string" || typeof data.created !== "boolean") {
    return { error: "The import result could not be confirmed. Retry to check the saved UTMSPACE references." };
  }
  revalidatePath("/admin/checkouts");
  revalidatePath(`/admin/checkouts/${data.roomId}`);
  if (data.reopened === true || data.appended === true) {
    revalidatePath("/admin");
    revalidatePath("/admin/checkouts/inspection");
    revalidatePath("/staff");
    revalidatePath("/staff/checkouts");
    revalidatePath("/utmspace");
  }
  return { created: data.created as boolean, roomId: data.roomId as string, reason: data.reason as string | undefined,
    ...(data.reopened === true ? { reopened: true as const } : {}),
    ...(data.appended === true ? { appended: true as const } : {}),
    ...(Array.isArray(data.alreadySavedSourceIds) && data.alreadySavedSourceIds.every((id: unknown) => typeof id === "string")
      ? { alreadySavedSourceIds: data.alreadySavedSourceIds as string[] } : {}) };
}

export async function assignImportedCheckout(id: string, form: FormData) {
  await requireRole(["admin"]);
  const db = await createClient();
  const { data: room } = await db.from("checkout_rooms").select("id,utmspace_pdf_source,reinspection_started_at")
    .eq("id", id).is("deleted_at", null).eq("status", "second_inspection").maybeSingle();
  if (!room?.utmspace_pdf_source && !room?.reinspection_started_at) redirect(`/admin/checkouts/${id}?error=This+PDF+room+is+no+longer+awaiting+assignment`);
  const result = await bulkAssignCheckouts([id], String(form.get("assignee") || ""), "maintenance");
  if ("error" in result || !result.count) {
    redirect(`/admin/checkouts/${id}?error=${encodeURIComponent("error" in result ? result.error || "Unable to assign maintenance." : "The room is no longer awaiting assignment.")}`);
  }
  revalidatePath(`/admin/checkouts/${id}`);
  redirect(`/admin/checkouts/${id}`);
}

