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

type ValidatedPdfRoom = ReturnType<typeof checkoutPdfRoomPreviewSchema.parse>;
type ReinspectionCandidate = { roomId: string; readyAt: string; referenceNo: string };
type ReinspectionResult = ReinspectionCandidate | { candidate: null } | { blockedReason: string } | { error: string };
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
    return { skipped: true as const, roomId: imported[0].checkout_room_id as string,
      reason: "These UTMSPACE defects were already imported; the existing record was retained." };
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
  } else if (existing) return { skipped: true as const, roomId: existing.id as string,
    reason: "This room already has a record in the current batch. Its saved defects and progress were retained." };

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
  const { data, error } = await db.rpc("import_checkout_pdf_room", {
    p_room: validation.data, p_import_id: importId, p_photos: paths,
  });
  if (error) return { error: error.message };
  if (!data || typeof data.roomId !== "string" || typeof data.created !== "boolean") {
    return { error: "The import result could not be confirmed. Retry to check the saved UTMSPACE references." };
  }
  revalidatePath("/admin/checkouts");
  revalidatePath(`/admin/checkouts/${data.roomId}`);
  if (data.reopened === true) {
    revalidatePath("/admin");
    revalidatePath("/admin/checkouts/inspection");
    revalidatePath("/staff");
    revalidatePath("/staff/checkouts");
    revalidatePath("/utmspace");
  }
  return { created: data.created as boolean, roomId: data.roomId as string, reason: data.reason as string | undefined,
    ...(data.reopened === true ? { reopened: true as const } : {}) };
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
