"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, FileText, LoaderCircle, Trash2, Undo2, Upload, X } from "lucide-react";
import { prepareCheckoutPdfRoom, finishCheckoutPdfRoom, getCheckoutPdfReinspectionCandidate } from "@/app/(dashboard)/admin/checkouts/pdf-actions";
import { canonicalCheckoutPdfDescription, checkoutPdfGeneratedTitle, checkoutPdfSourceBlockReason, isCheckoutPdfPlaceholderTitle, type CheckoutPdfRoomInput } from "@/lib/checkout-pdf-import";
import type { CheckoutPdfBrowserResult, CheckoutPdfPhoto } from "@/lib/checkout-pdf-browser";
import { MAX_CHECKOUT_PDF_BYTES, MAX_CHECKOUT_PDF_MB } from "@/lib/checkout-pdf-limits";
import { CHECKOUT_PHOTO_UPLOAD_CONCURRENCY, mapCheckoutPhotos } from "@/lib/checkout-photo-uploads";
import { createClient } from "@/lib/supabase/client";
import { isHousekeepingDefect, isRepairDefect } from "@/lib/checkouts";
import { getCheckoutDefectResponsibility } from "@/lib/checkout-defect-responsibility";
import { getCheckoutPdfPendingSummary, isCheckoutPdfConfirmedSavedOutcome, type CheckoutPdfImportOutcome } from "@/lib/checkout-pdf-pending-summary";
import { getCheckoutPdfConfirmedFinding } from "@/lib/checkout-pdf-confirmed-findings";
import { CheckoutFurnitureOwner } from "./checkout-furniture-owner";
import styles from "./checkout-pdf-import.module.css";

type Room = CheckoutPdfBrowserResult["rooms"][number];
type Outcome = CheckoutPdfImportOutcome;
type AppendCandidate = { appendRoomId: string; alreadySavedSourceIds: string[] };
type ReinspectionCandidate = { roomId: string; readyAt: string; referenceNo: string };
const roomKey = (room: Pick<Room, "blockCode" | "roomNo">) => `${room.blockCode}:${room.roomNo}`;
const defectKey = (room: Room, sourceId: string) => `${roomKey(room)}:${sourceId}`;
const onlyCleaning = (defects: Room["defects"]) => defects.some(isHousekeepingDefect) && defects.every(defect => !isRepairDefect(defect));
const scopeDefects = (room: Room, defects = room.defects) => defects.map(defect => ({
  ...defect, work_scope: getCheckoutDefectResponsibility(room.blockCode, room.roomNo, defect).scope,
  sourceBlockReason: checkoutPdfSourceBlockReason(room.blockCode, room.roomNo, defect),
}));
const sourcePhotoLabel = (photo: CheckoutPdfPhoto) => ({ before: "Source Before photo", after: "Source After photo", recheck: "Source recheck photo" })[photo.label];
function photoType(type: string): "image/jpeg" | "image/png" | "image/webp" {
  if (type === "image/jpeg" || type === "image/png" || type === "image/webp") return type;
  throw new Error("A source photo has an unsupported format. Read the PDF again.");
}

function SourcePhoto({ photo, title, onOpen }: { photo: CheckoutPdfPhoto; title: string; onOpen: () => void }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const next = URL.createObjectURL(photo.file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [photo.file]);
  return <button className={styles.photo} type="button" onClick={onOpen} aria-label={`Open ${photo.label} photo for ${title}`}>
    {url && <img src={url} alt={`${title} - source ${photo.label} photo`} loading="lazy" />}
    <span>{sourcePhotoLabel(photo)}<small>PDF page {photo.sourcePage}</small></span>
  </button>;
}

function PhotoDialog({ photo, title, onClose }: { photo: CheckoutPdfPhoto; title: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState("");
  useEffect(() => {
    const next = URL.createObjectURL(photo.file);
    setUrl(next);
    dialog.current?.showModal();
    return () => URL.revokeObjectURL(next);
  }, [photo.file]);
  return <dialog ref={dialog} className={styles.photoDialog} aria-label="Source defect photo" onClose={onClose}>
    <div className={styles.photoDialogHead}><strong>{title}</strong><button type="button" className={styles.close} aria-label="Close source photo" onClick={() => dialog.current?.close()}><X size={22}/></button></div>
    <p>{sourcePhotoLabel(photo)} · PDF page {photo.sourcePage}</p>
    {url && <img src={url} alt={`${title} - source ${photo.label} photo`} />}
  </dialog>;
}

export function CheckoutPdfImport({ blocks }: { blocks: { id: number; code: string }[] }) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const sourceFile = useRef<File | null>(null);
  const downloadUrls = useRef(new Set<string>());
  const mounted = useRef(false);
  const readController = useRef<AbortController | null>(null);
  const readSequence = useRef(0);
  // Parser titles are generated. Only an explicit meaningful title edit opts out
  // of following the description; keep that choice when its room is unmounted.
  const customTitles = useRef<Set<string>>(new Set());
  const [parsed, setParsed] = useState<CheckoutPdfBrowserResult | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expandedRooms, setExpandedRooms] = useState<Set<string>>(new Set());
  const [checkedEnglish, setCheckedEnglish] = useState<Set<string>>(new Set());
  const [confirmedSourceRoom, setConfirmedSourceRoom] = useState(false);
  const [reinspectionCandidates, setReinspectionCandidates] = useState<Record<string, ReinspectionCandidate>>({});
  const [appendCandidates, setAppendCandidates] = useState<Record<string, AppendCandidate>>({});
  const [reinspectionConfirmed, setReinspectionConfirmed] = useState<Set<string>>(new Set());
  const [checkingReinspection, setCheckingReinspection] = useState(false);
  const [reinspectionError, setReinspectionError] = useState("");
  const [existingSourceConflicts, setExistingSourceConflicts] = useState<Record<string, string>>({});
  const [excludedDefects, setExcludedDefects] = useState<Set<string>>(new Set());
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [failedByRoom, setFailedByRoom] = useState<Record<string, string>>({});
  const [uncertainSaveRooms, setUncertainSaveRooms] = useState(new Set<string>());
  const [submissionAttempted, setSubmissionAttempted] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState<{ photo: CheckoutPdfPhoto; title: string } | null>(null);
  const blockIds = useMemo(() => new Map(blocks.map(block => [block.code.replace(/^block\s*/i, "").trim().toUpperCase(), block.id])), [blocks]);

  useEffect(() => {
    mounted.current = true;
    const urls = downloadUrls.current;
    return () => {
      mounted.current = false;
      readController.current?.abort();
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);
  // Prior saved references are separate from user exclusions. Only an exact
  // read-only server reconciliation may omit prior source rows from submission.
  const priorSaved = (room: Room, sourceId: string) => appendCandidates[roomKey(room)]?.alreadySavedSourceIds.includes(sourceId) === true;
  const includedFindings = (room: Room) => scopeDefects(room).filter(defect => !priorSaved(room, defect.sourceId) && !excludedDefects.has(defectKey(room, defect.sourceId)));
  const importableRooms = parsed?.rooms.map(room => ({ ...room, defects: includedFindings(room) })).filter(room => room.defects.length > 0) || [];
  const chosen = importableRooms.filter(room => selected.has(roomKey(room)));
  const pending = chosen.filter(room => !outcomes[roomKey(room)]);
  const photoCount = chosen.reduce((sum, room) => sum + room.defects.reduce((count, defect) => count + defect.photos.length, 0), 0);
  const defectCount = chosen.reduce((sum, room) => sum + room.defects.filter(defect => !defect.sourceBlockReason && defect.work_scope !== "utmspace_reference").length, 0);
  const referenceCount = chosen.reduce((sum, room) => sum + room.defects.filter(defect => !defect.sourceBlockReason && defect.work_scope === "utmspace_reference").length, 0);
  const sourceBlocked = pending.some(room => existingSourceConflicts[roomKey(room)] || room.defects.some(defect => defect.sourceBlockReason));
  const sourceReviewCount = chosen.reduce((sum, room) => sum + room.defects.filter(defect => defect.sourceBlockReason).length, 0);
  const reviewNeeded = pending.some(room => room.defects.some(defect => defect.needsReview && !checkedEnglish.has(defectKey(room, defect.sourceId))));
  const invalidEnglish = pending.some(room => room.defects.some(defect => !defect.description.trim() || !defect.title.trim()));
  const oversizedRooms = pending.filter(room => room.defects.length > 50 || room.defects.reduce((count, defect) => count + defect.photos.length, 0) > 20);
  const created = Object.values(outcomes).filter(outcome => outcome.created).length;
  const appended = Object.values(outcomes).filter(outcome => outcome.appended).length;
  const reopened = Object.values(outcomes).filter(outcome => outcome.reopened).length;
  const skipped = Object.values(outcomes).filter(outcome => !outcome.created).length;
  const busy = reading || saving || checkingReinspection || exporting;
  const reinspectionNeedsConfirmation = pending.some(room => reinspectionCandidates[roomKey(room)] && !reinspectionConfirmed.has(roomKey(room)));
  const partialReinspection = pending.some(room => reinspectionCandidates[roomKey(room)] && parsed?.rooms.find(original => roomKey(original) === roomKey(room))?.defects.length !== room.defects.length);
  const partialAppend = pending.some(room => {
    const candidate = appendCandidates[roomKey(room)];
    const original = parsed?.rooms.find(item => roomKey(item) === roomKey(room));
    return Boolean(candidate && original && original.defects.length - candidate.alreadySavedSourceIds.length !== room.defects.length);
  });
  const sourceRoomNeedsConfirmation = Boolean(parsed?.sourceRoomMismatch && !confirmedSourceRoom);
  const blockingErrors = parsed
    ? Array.isArray(parsed.blockingErrors) ? parsed.blockingErrors : ["The PDF check could not be confirmed. Read the report again."]
    : [];
  const summary = parsed && submissionAttempted ? getCheckoutPdfPendingSummary({
    rooms: parsed.rooms, outcomes, selected, excludedDefects, checkedEnglish, existingSourceConflicts,
    reinspectionCandidates, reinspectionConfirmed, blockingErrors, reinspectionError,
    sourceRoomNeedsConfirmation, failedByRoom, uncertainSaveRooms,
    alreadySavedBefore: Object.fromEntries(Object.entries(appendCandidates).map(([key, candidate]) => [key, candidate.alreadySavedSourceIds])),
  }) : null;
  const roomsNeedingReview = summary ? summary.pendingRooms.length + summary.partialRooms.length : 0;
  const safeDownloadRooms = summary?.downloadableRooms.filter(room => parsed?.roomPages?.[room.key]?.length) || [];
  const unsafeDownloadRooms = summary?.pendingRooms.filter(room => !safeDownloadRooms.some(safe => safe.key === room.key)) || [];

  useEffect(() => {
    if (!submissionAttempted || !roomsNeedingReview) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [submissionAttempted, roomsNeedingReview]);

  function chooseNewFile() {
    if (roomsNeedingReview && !window.confirm("This PDF still has rooms or findings to review. Download the remaining report first if needed. Replacing this preview clears its review list; saved rooms are retained. Continue?")) return;
    if (fileInput.current) fileInput.current.value = "";
    fileInput.current?.click();
  }

  function downloadPdf(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    downloadUrls.current.add(url);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    try { anchor.click(); } finally { anchor.remove(); }
    // Let the browser finish accepting the Blob before releasing it.
    window.setTimeout(() => {
      if (downloadUrls.current.delete(url)) URL.revokeObjectURL(url);
    }, 60_000);
  }

  async function downloadPendingPdf() {
    if (busy || !parsed?.roomPages || !sourceFile.current || !safeDownloadRooms.length) return;
    setExporting(true); setExportError("");
    const file = sourceFile.current;
    const sequence = readSequence.current;
    const current = () => mounted.current && sourceFile.current === file && readSequence.current === sequence;
    try {
      const { createCheckoutPendingPdf } = await import("@/lib/checkout-pdf-pending");
      const blob = await createCheckoutPendingPdf(file, parsed.roomPages, safeDownloadRooms.map(room => room.key));
      if (current()) downloadPdf(blob, file.name.replace(/\.pdf$/i, "") + "_Pending_Rooms.pdf");
    } catch (cause) {
      if (current()) setExportError(cause instanceof Error ? cause.message : "Unable to create the pending rooms PDF.");
    } finally {
      if (current()) setExporting(false);
    }
  }

  function downloadOriginalForReview() {
    const file = sourceFile.current;
    if (busy || !file) return;
    downloadPdf(file, file.name.replace(/\.pdf$/i, "") + "_Original_Review_Only.pdf");
  }

  function cancelRead() {
    readSequence.current++;
    readController.current?.abort();
    setReading(false);
    setCheckingReinspection(false);
    setProgress("");
  }

  async function selectFile(file?: File) {
    if (!file || saving || exporting) return;
    readController.current?.abort();
    const sequence = ++readSequence.current;
    const controller = new AbortController();
    readController.current = controller;
    customTitles.current.clear();
    sourceFile.current = null;
    setSubmissionAttempted(false); setFailedByRoom({}); setUncertainSaveRooms(new Set()); setExportError("");
    setParsed(null); setConfirmedSourceRoom(false); setAppendCandidates({}); setReinspectionCandidates({}); setReinspectionConfirmed(new Set()); setCheckingReinspection(false); setReinspectionError(""); setExistingSourceConflicts({}); setSelected(new Set()); setExpandedRooms(new Set()); setCheckedEnglish(new Set()); setExcludedDefects(new Set()); setOutcomes({}); setError(""); setZoom(null);
    if (!/\.pdf$/i.test(file.name) || file.size === 0 || file.size > MAX_CHECKOUT_PDF_BYTES) {
      setError(`Choose a PDF report up to ${MAX_CHECKOUT_PDF_MB} MB.`);
      return;
    }
    setReading(true); setProgress("Reading the PDF report…");
    let checkingCandidate = false;
    try {
      const { readCheckoutPdf } = await import("@/lib/checkout-pdf-browser");
      const result = await readCheckoutPdf(file, status => {
        if (sequence === readSequence.current) setProgress(status.message || `Reading PDF page ${status.page} of ${status.totalPages}…`);
      }, controller.signal);
      if (sequence !== readSequence.current) return;
      if (!result.rooms.length && !result.blockingErrors?.length) throw new Error("No Block A or B rooms with defect details were found. Upload the original UTMSPACE PDF report.");
      sourceFile.current = file;
      setParsed(result);
      setSelected(new Set(result.rooms.map(roomKey)));
      setExpandedRooms(new Set(result.rooms.length ? [roomKey(result.rooms[0])] : []));
      // Existing eligible PM rooms need a separate explicit, race-protected
      // reinspection decision. Read-only candidate lookup never creates work.
      const pmRooms = result.rooms.filter(room => room.defects.length > 0 && room.defects.every(defect => defect.sourceId.startsWith("PM-")));
      if (pmRooms.length) {
        checkingCandidate = true;
        setCheckingReinspection(true);
        setProgress("Checking existing room records…");
        const candidates: Record<string, ReinspectionCandidate> = {};
        const append: Record<string, AppendCandidate> = {};
        const sourceConflicts: Record<string, string> = {};
        // Limit database lookup batches for large combined PM PDFs. Cancel
        // stops subsequent batches; late responses never overwrite a newer read.
        candidateBatches: for (let start = 0; start < pmRooms.length; start += 4) {
          const batch = pmRooms.slice(start, start + 4);
          const results = await Promise.all(batch.map(room => getCheckoutPdfReinspectionCandidate(makeInput(room, result, false))));
          if (sequence !== readSequence.current || controller.signal.aborted) return;
          for (let index = 0; index < batch.length; index++) {
            const candidate = results[index], room = batch[index];
            if ("error" in candidate) { setReinspectionError(candidate.error); break candidateBatches; }
            if ("blockedReason" in candidate) sourceConflicts[roomKey(room)] = candidate.blockedReason;
            if ("appendRoomId" in candidate) {
              const ids = "alreadySavedSourceIds" in candidate ? candidate.alreadySavedSourceIds : undefined;
              const sourceIds = new Set(room.defects.map(defect => defect.sourceId));
              if (typeof candidate.appendRoomId !== "string" || !candidate.appendRoomId || !Array.isArray(ids) || !ids.length || ids.length >= sourceIds.size || new Set(ids).size !== ids.length || ids.some(id => typeof id !== "string" || !sourceIds.has(id)) ||
                  room.defects.some(defect => !ids.includes(defect.sourceId) && getCheckoutPdfConfirmedFinding(room.blockCode, room.roomNo, defect)?.scope !== "housekeeping")) {
                setReinspectionError("The existing source reconciliation could not be confirmed. Read the original PDF again."); break candidateBatches;
              }
              append[roomKey(room)] = { appendRoomId: candidate.appendRoomId, alreadySavedSourceIds: ids };
            } else if ("roomId" in candidate) candidates[roomKey(room)] = candidate;
          }
          setProgress(`Checking existing room records: ${Math.min(start + batch.length, pmRooms.length)} of ${pmRooms.length}…`);
        }
        setReinspectionCandidates(candidates);
        setAppendCandidates(append);
        setExistingSourceConflicts(sourceConflicts);
        checkingCandidate = false;
        setCheckingReinspection(false);
      }
      setProgress("");
    } catch (cause) {
      if (sequence === readSequence.current && !controller.signal.aborted) {
        const message = cause instanceof Error ? cause.message : "Unable to read this PDF. Please try the original UTMSPACE report.";
        if (checkingCandidate) setReinspectionError(message); else setError(message);
      }
    } finally {
      if (sequence === readSequence.current) { setReading(false); setCheckingReinspection(false); }
    }
  }

  function updateEnglish(key: string, sourceId: string, field: "title" | "description", value: string) {
    const titleKey = `${key}:${sourceId}`;
    if (field === "title") {
      if (isCheckoutPdfPlaceholderTitle(value)) customTitles.current.delete(titleKey);
      else customTitles.current.add(titleKey);
    }
    const followDescription = field === "description" && !customTitles.current.has(titleKey);
    setParsed(current => current ? { ...current, rooms: current.rooms.map(room => roomKey(room) === key ? { ...room, defects: room.defects.map(defect => defect.sourceId === sourceId ? {
      ...defect, [field]: value,
      ...(followDescription ? { title: value.trim() ? checkoutPdfGeneratedTitle(value, room.roomNo) : `English translation required ${room.roomNo}` } : {}),
    } : defect) } : room) } : current);
  }

  function finishEnglishDescription(key: string, sourceId: string, value: string) {
    // Wait for the completed edit, so typing a compound finding is not interrupted.
    const description = canonicalCheckoutPdfDescription(value);
    if (description !== value) updateEnglish(key, sourceId, "description", description);
  }

  function toggleDefect(room: Room, sourceId: string) {
    if (busy || outcomes[roomKey(room)] || priorSaved(room, sourceId)) return;
    const key = defectKey(room, sourceId);
    setExcludedDefects(current => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
    setZoom(current => current && room.defects.find(defect => defect.sourceId === sourceId)?.photos.includes(current.photo) ? null : current);
    setError(""); setProgress("");
  }

  function toggleRoom(room: Room, open: boolean) {
    const key = roomKey(room);
    setExpandedRooms(current => {
      if (current.has(key) === open) return current;
      const next = new Set(current);
      if (open) next.add(key); else next.delete(key);
      return next;
    });
    if (!open) setZoom(current => current && room.defects.some(defect => defect.photos.includes(current.photo)) ? null : current);
  }

  function makeInput(room: Room, source = parsed, includeReinspection = true): CheckoutPdfRoomInput {
    const blockId = blockIds.get(room.blockCode);
    if (!source || !blockId) throw new Error(`Block ${room.blockCode} is not available in this system.`);
    if (room.defects.length > 50 || room.defects.reduce((count, defect) => count + defect.photos.length, 0) > 20) {
      throw new Error(`${room.roomNo} has more than 50 defects or 20 photos. Import a smaller room report.`);
    }
    return {
      blockId, blockCode: room.blockCode, roomNo: room.roomNo, filename: source.sourceFileName, fileHash: source.sourceSha256,
      ...(includeReinspection && reinspectionConfirmed.has(roomKey(room)) && reinspectionCandidates[roomKey(room)] ? {
        reinspectRoomId: reinspectionCandidates[roomKey(room)].roomId,
        reinspectReadyAt: reinspectionCandidates[roomKey(room)].readyAt,
      } : {}),
      defects: room.defects.map(defect => ({
        sourceId: defect.sourceId, inspectionId: defect.inspectionId,
        pmSourceResponsibility: defect.pmSourceResponsibility, importBlockReason: defect.importBlockReason,
        pmCorrectionReference: defect.pmCorrectionReference,
        originalItem: defect.originalItem, originalFinding: defect.originalFinding, originalAction: defect.originalAction,
        sourceStatus: defect.sourceStatus, description: defect.description.trim(), title: defect.title.trim(), reportedDate: defect.reportedDate,
        pageNumber: defect.pageNumber,
        conflictingDetails: defect.conflictingDetails?.map(detail => ({
          originalItem: detail.originalItem, originalFinding: detail.originalFinding, originalAction: detail.originalAction,
          sourceStatus: detail.sourceStatus, pageNumber: detail.pageNumber, y: detail.y,
        })),
        photos: defect.photos.map(photo => ({ label: photo.label, sourcePage: photo.sourcePage, type: photoType(photo.file.type), size: photo.file.size })),
      })),
    };
  }

  async function saveRooms() {
    if (!parsed || busy || !pending.length || sourceBlocked || partialReinspection || partialAppend || reviewNeeded || invalidEnglish || oversizedRooms.length || blockingErrors.length || sourceRoomNeedsConfirmation || reinspectionNeedsConfirmation || reinspectionError) return;
    setSaving(true); setError(""); setExportError("");
    let changed = false;
    let activeRoomKey: string | undefined;
    function verifyAppendOutcome(key: string, outcome: Outcome) {
      const candidate = appendCandidates[key];
      if (!candidate || !isCheckoutPdfConfirmedSavedOutcome(outcome)) return;
      // A new item save alone cannot verify the complete original PDF. Require
      // the server to reconfirm the exact prior room and all retained references.
      if (outcome.roomId !== candidate.appendRoomId || (outcome.created && !outcome.appended) ||
          candidate.alreadySavedSourceIds.some(id => !outcome.alreadySavedSourceIds?.includes(id))) {
        throw new Error("The retained source records could not be verified after this append. Retry the source check; do not re-upload the original pages.");
      }
    }
    function clearSaveUncertainty(key: string, outcome: Outcome) {
      if (!isCheckoutPdfConfirmedSavedOutcome(outcome)) return;
      setUncertainSaveRooms(current => {
        if (!current.has(key)) return current;
        const next = new Set(current); next.delete(key); return next;
      });
    }
    try {
      // Validate every selected room before saving the first one.
      const { checkoutPdfRoomSchema } = await import("@/lib/checkout-pdf-import");
      const inputs = pending.map(room => {
        activeRoomKey = roomKey(room);
        const result = checkoutPdfRoomSchema.safeParse(makeInput(room));
        if (!result.success) {
          const issue = result.error.issues[0];
          const defectIndex = issue?.path[0] === "defects" && typeof issue.path[1] === "number" ? issue.path[1] : null;
          const source = defectIndex === null ? "" : `${room.defects[defectIndex]?.sourceId || "Source defect"}: `;
          throw new Error(`${room.roomNo}: ${source}${issue?.message || "Check the PDF room details."}`);
        }
        return { room, input: result.data };
      });
      for (let index = 0; index < inputs.length; index++) {
        const { room, input } = inputs[index];
        activeRoomKey = roomKey(room);
        setFailedByRoom(current => {
          if (!(roomKey(room) in current)) return current;
          const next = { ...current }; delete next[roomKey(room)]; return next;
        });
        const roomProgress = `room ${index + 1} of ${inputs.length} remaining`;
        setProgress(`Preparing ${room.roomNo} · ${roomProgress}…`);
        const prepared = await prepareCheckoutPdfRoom(input);
        if ("error" in prepared) throw new Error(`${room.roomNo}: ${prepared.error}`);
        if ("skipped" in prepared) {
          const ids = "alreadySavedSourceIds" in prepared ? prepared.alreadySavedSourceIds : undefined;
          const outcome: Outcome = { created: false, roomId: prepared.roomId, reason: prepared.reason, ...(Array.isArray(ids) && ids.every(id => typeof id === "string") ? { alreadySavedSourceIds: ids } : {}) };
          verifyAppendOutcome(roomKey(room), outcome);
          clearSaveUncertainty(roomKey(room), outcome);
          setOutcomes(current => ({ ...current, [roomKey(room)]: outcome }));
          continue;
        }
        const expectedPhotos = room.defects.reduce((count, defect) => count + defect.photos.length, 0);
        if (prepared.uploads.length !== expectedPhotos) throw new Error(`${room.roomNo}: photo preparation was incomplete. Please retry.`);
        const storage = createClient().storage.from("checkout-evidence");
        let uploaded = 0;
        const paths = await mapCheckoutPhotos(prepared.uploads, CHECKOUT_PHOTO_UPLOAD_CONCURRENCY, async upload => {
          const defect = room.defects.find(item => item.sourceId === upload.sourceId);
          const photo = defect?.photos[upload.photoIndex];
          if (!photo) throw new Error(`${room.roomNo}: a photo reference could not be matched. Please read the report again.`);
          const transfer = await storage.uploadToSignedUrl(upload.path, upload.token, photo.file, { contentType: photo.file.type });
          if (transfer.error) throw new Error(`${room.roomNo}: a photo could not upload. ${transfer.error.message} Please retry.`);
          uploaded++;
          setProgress(`Uploading ${room.roomNo} photos: ${uploaded} of ${expectedPhotos} · ${roomProgress}…`);
          return { path: upload.path, sourceId: upload.sourceId, photoIndex: upload.photoIndex };
        });
        setProgress(`Saving ${room.roomNo} with its defect photos · ${roomProgress}…`);
        // A lost save response may still have committed on the server. Until an
        // exact successful outcome is returned, the original is review only.
        setUncertainSaveRooms(current => new Set(current).add(roomKey(room)));
        const result = await finishCheckoutPdfRoom(input, prepared.importId, paths);
        if ("error" in result) throw new Error(`${room.roomNo}: ${result.error}`);
        changed ||= result.created;
        verifyAppendOutcome(roomKey(room), result);
        clearSaveUncertainty(roomKey(room), result);
        setOutcomes(current => ({ ...current, [roomKey(room)]: result }));
      }
      setProgress("Selected rooms were checked. See the import results and remaining review below.");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Unable to finish the import. Retry the remaining rooms.";
      const failedKey = activeRoomKey;
      if (failedKey) setFailedByRoom(current => ({ ...current, [failedKey]: message }));
      setProgress("");
      setError(message);
    } finally {
      setSubmissionAttempted(true);
      setSaving(false);
      if (changed) router.refresh();
    }
  }

  return <section className={`panel checkout-create ${styles.panel}`} aria-labelledby="checkout-pdf-title">
    <div className={styles.head}>
      <div><p className={styles.eyebrow}>UTMSPACE report</p><h3 id="checkout-pdf-title">Upload PDF · Create Defect Forms</h3><p>Review room numbers, English descriptions and photos, then create the selected rooms. Rooms with only Fan, Toilet, Floor, WC, Sink, Curtain, Floor trap, Table, Door, Wardrobe or Bed dirty go directly to Assign Cleaner; other defects follow maintenance.</p></div>
      <button type="button" className="button" disabled={busy} onClick={chooseNewFile}><Upload size={18}/>Upload PDF</button>
    </div>
    <input ref={fileInput} className={styles.fileInput} type="file" accept=".pdf,application/pdf" aria-label="UTMSPACE PDF report" disabled={busy} onChange={event => void selectFile(event.target.files?.[0])}/>
    {!parsed && !reading && <p className={styles.hint}><FileText size={18}/>Original UTMSPACE defect reports or PM checklists · Block A &amp; B · PDF up to {MAX_CHECKOUT_PDF_MB} MB</p>}
    {reading && <div className={styles.progress} role="status"><LoaderCircle size={20} className={styles.spin}/><span>{progress}</span><button className="button secondary" type="button" onClick={cancelRead}>Cancel reading</button></div>}
    {parsed && <>
      <div className={styles.reportName}><FileText size={18}/><strong>{parsed.sourceFileName}</strong><span>{blockingErrors.length ? "Check required" : "Preview"}</span></div>
      {parsed.sourceRoomMismatch && <div className={styles.notice} role="alert"><strong>Room number mismatch</strong><p>The filename refers to {parsed.sourceRoomMismatch.filenameRoom}, but the PDF identifies {parsed.sourceRoomMismatch.pdfRoom}. Import uses the room number inside the original PDF.</p><label className={styles.reviewCheck}><input type="checkbox" checked={confirmedSourceRoom} disabled={busy || Object.keys(outcomes).length > 0} onChange={event => setConfirmedSourceRoom(event.target.checked)}/><span>Confirm the source room is {parsed.sourceRoomMismatch.pdfRoom}.</span></label></div>}
      {blockingErrors.length > 0 && <div className={styles.error} role="alert"><strong>This PDF cannot be imported.</strong><ul>{blockingErrors.map((message, index) => <li key={index}>{message}</li>)}</ul><p>Upload the complete original report after these source details have been checked.</p></div>}
      <div className={styles.metrics} aria-label="Selected report totals"><div><strong>{chosen.length}</strong><span>rooms selected</span></div><div><strong>{defectCount}</strong><span>defect items</span></div><div><strong>{photoCount}</strong><span>source photos</span></div></div>
      <p className={styles.hint}>Known UTM SPACE furniture repairs are kept as source references and excluded from KLG work. Mixed or unrecorded ownership stays for review; the eleven cleaning categories still go to housekeeping. Delete report excludes an item and its photos; Undo restores them. An After photo does not mark a defect completed.</p>
      {sourceReviewCount > 0 && <p className={styles.notice} role="status">{sourceReviewCount} source item{sourceReviewCount === 1 ? "" : "s"} selected for review only, not included in the defect or reference count. Review the original responsibility; use Delete report or deselect the room before creating forms.</p>}
      {referenceCount > 0 && <p className={styles.saved} role="status">{referenceCount} UTM SPACE furniture report{referenceCount === 1 ? "" : "s"} kept as source reference{referenceCount === 1 ? "" : "s"}, outside KLG Defect Forms. All corresponding source photos are retained.</p>}
      {reinspectionError && <p className={styles.error} role="alert">Existing room check failed: {reinspectionError}. Read the PDF again before creating forms.</p>}
      {parsed.warnings.length > 0 && <div className={styles.notice}><strong>Report notes</strong><ul>{parsed.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></div>}
      <div className={styles.selectionTools}><label><input type="checkbox" checked={importableRooms.length > 0 && importableRooms.every(room => selected.has(roomKey(room)))} disabled={saving || !importableRooms.length} onChange={event => setSelected(new Set(event.target.checked ? importableRooms.map(roomKey) : []))}/>Select all rooms</label><span>Review the English wording before creating forms.</span></div>
      <div className={styles.roomList}>{parsed.rooms.map(room => {
        const key = roomKey(room), outcome = outcomes[key];
        const includedDefects = includedFindings(room);
        const appendCandidate = appendCandidates[key];
        const roomReviewOnly = includedDefects.filter(defect => defect.sourceBlockReason).length;
        const cleaningOnly = !appendCandidate && !roomReviewOnly && onlyCleaning(includedDefects);
        const roomReferences = includedDefects.filter(defect => !defect.sourceBlockReason && defect.work_scope === "utmspace_reference").length;
        const roomWorkCount = includedDefects.length - roomReferences - roomReviewOnly;
        const referencesOnly = roomReferences > 0 && roomWorkCount === 0;
        const needsReviewCount = outcome ? 0 : includedDefects.filter(defect => defect.needsReview && !checkedEnglish.has(defectKey(room, defect.sourceId))).length;
        return <details key={key} className={styles.room} open={expandedRooms.has(key)} onToggle={event => { if (event.target === event.currentTarget) toggleRoom(room, event.currentTarget.open); }}>
          <summary><span className={styles.roomName}>Block {room.blockCode} · {room.roomNo}</span><span>{roomWorkCount} defect{roomWorkCount === 1 ? "" : "s"}</span>{appendCandidate && <span className={styles.outcome}>{appendCandidate.alreadySavedSourceIds.length} previously saved</span>}{roomReferences > 0 && <span className={styles.outcome}>{roomReferences} UTM SPACE reference{roomReferences === 1 ? "" : "s"}</span>}{(roomReviewOnly > 0 || existingSourceConflicts[key]) && <span className={styles.outcome}>Source review required{roomReviewOnly > 0 ? ` · ${roomReviewOnly}` : ""}</span>}{cleaningOnly && <span className={styles.outcome}>Cleaning Only · Assign Cleaner</span>}{needsReviewCount > 0 && <span className={styles.outcome} aria-label={`Needs review: ${needsReviewCount} defect${needsReviewCount === 1 ? "" : "s"} in ${room.roomNo}`}>Needs review · {needsReviewCount}</span>}{outcome && <span className={styles.outcome}>{outcome.reopened ? "Reopened" : outcome.appended ? "Appended" : outcome.created ? "Created" : "Skipped"}</span>}</summary>
          {expandedRooms.has(key) && <div className={styles.roomBody}>
            <label className={styles.roomCheck}><input type="checkbox" checked={includedDefects.length > 0 && selected.has(key)} disabled={saving || Boolean(outcome) || !includedDefects.length} onChange={event => setSelected(current => { const next = new Set(current); if (event.target.checked) next.add(key); else next.delete(key); return next; })}/>Include {room.roomNo}</label>
            {existingSourceConflicts[key] && <div className={styles.notice} role="alert"><strong>Existing source record</strong><p>{existingSourceConflicts[key]} Deselect this room and review its current records.</p></div>}
            {appendCandidate && <div className={styles.notice}>
              <strong>Append confirmed outstanding findings · Existing room</strong>
              <p>{appendCandidate.alreadySavedSourceIds.length} exact source findings are already saved. Only the remaining selected findings will be checked for append to the same room. Existing work, assignments, stages and photos are retained. Cleaner handover still requires repairs and painting to be complete.</p>
            </div>}
            {reinspectionCandidates[key] && <div className={styles.notice}>
              <strong>Second inspection · Existing Ready for Occupancy room</strong>
              <p>{reinspectionCandidates[key].referenceNo} will be reopened for the complete new PM inspection. Previous repairs, painting, cleaning, photos and history are retained.</p>
              {includedDefects.length !== room.defects.length && <p className={styles.hint}>Reinspection requires the full reviewed report. Restore removed findings or deselect this room.</p>}
              <label className={styles.reviewCheck}><input type="checkbox" checked={reinspectionConfirmed.has(key)} disabled={busy || Boolean(outcome)} onChange={event => setReinspectionConfirmed(current => { const next = new Set(current); if (event.target.checked) next.add(key); else next.delete(key); return next; })}/><span>Reopen {room.roomNo} for this new inspection.</span></label>
            </div>}
            {!includedDefects.length && <p className={styles.saved}>All reports removed. This room will not create a Defect Form. Undo an item to include it again.</p>}
            {outcome && <p className={styles.saved}>{outcome.reopened ? "Room reopened for the new inspection. Previous records retained; new work is ready for assignment." : outcome.appended ? "Outstanding source findings appended. Prior work and assignments retained; cleaner handover follows the existing repair and painting completion rules." : outcome.created ? referencesOnly ? "Room source references saved. No KLG maintenance defects were created." : cleaningOnly ? "Defect Form created. Ready to assign a cleaner." : "Defect Form created. Ready to assign maintenance staff." : outcome.reason || "This room already exists and was skipped."}{outcome.roomId && <> <a href={`/admin/checkouts/${outcome.roomId}`}>Open room</a></>}</p>}
            {room.defects.map(defect => priorSaved(room, defect.sourceId) ? <article key={defect.sourceId} className={styles.defect}>
              <div className={styles.defectHead}><strong>{defect.sourceId}</strong><span>PDF page {defect.pageNumber}</span></div>
              <p className={styles.saved}><strong>Previously saved source · Retained</strong> · {defect.title}</p>
              <p className={styles.hint}>{defect.originalItem}: {defect.originalFinding}</p>
              {defect.photos.length > 0 && <div className={styles.photos}>{defect.photos.map((photo, index) => <SourcePhoto key={`${defect.sourceId}:${index}`} photo={photo} title={defect.title} onOpen={() => setZoom({ photo, title: defect.title })}/>)}</div>}
            </article> : excludedDefects.has(defectKey(room, defect.sourceId)) ? <article key={defect.sourceId} className={styles.removed}>
              <div><strong>{defect.sourceId}</strong><p>Removed from import · {defect.title}</p></div>
              <button type="button" className="button secondary" disabled={saving || Boolean(outcome)} aria-label={`Undo delete report ${defect.sourceId} in ${room.roomNo}`} onClick={() => toggleDefect(room, defect.sourceId)}><Undo2 size={16}/>Undo</button>
            </article> : <article key={defect.sourceId} className={styles.defect}>
              <div className={styles.defectHead}><strong>{defect.sourceId}</strong><span>PDF page {defect.pageNumber}</span><button type="button" className="button secondary" disabled={saving || Boolean(outcome)} aria-label={`Delete report ${defect.sourceId} in ${room.roomNo}`} onClick={() => toggleDefect(room, defect.sourceId)}><Trash2 size={16}/>Delete report</button></div>
              <CheckoutFurnitureOwner blockCode={room.blockCode} roomNo={room.roomNo} originalItem={defect.originalItem} conflictingItems={defect.conflictingDetails?.map(detail => detail.originalItem)}/>
              {getCheckoutPdfConfirmedFinding(room.blockCode, room.roomNo, defect) && <p className={styles.saved}><strong>Confirmed source-specific routing:</strong> {getCheckoutPdfConfirmedFinding(room.blockCode, room.roomNo, defect)?.scope === "housekeeping" ? "Cleaner" : "Maintenance"}. Original PDF item and responsibility retained.</p>}
              {checkoutPdfSourceBlockReason(room.blockCode, room.roomNo, defect) && <p className={styles.notice} role="alert"><strong>Review only — not importable.</strong> {checkoutPdfSourceBlockReason(room.blockCode, room.roomNo, defect)} Edit the English wording for review if needed, but it cannot approve source ownership. Remove the item from import or deselect the room.</p>}
              {!checkoutPdfSourceBlockReason(room.blockCode, room.roomNo, defect) && getCheckoutDefectResponsibility(room.blockCode, room.roomNo, defect).scope === "utmspace_reference" && <p className={styles.saved} aria-label={`UTM SPACE source reference ${defect.sourceId} in ${room.roomNo}`}><strong>UTM SPACE · Source reference only.</strong> This furniture repair or replacement is excluded from KLG Defect Forms. The source finding and photos are retained.</p>}
              <label className={styles.englishField}>Defect title<input aria-label={`Defect title ${defect.sourceId}`} value={defect.title} maxLength={240} disabled={saving || Boolean(outcome)} onChange={event => updateEnglish(key, defect.sourceId, "title", event.target.value)}/></label>
              <label className={styles.englishField}>English defect description<textarea aria-label={`English defect description ${defect.sourceId}`} value={defect.description} maxLength={2000} rows={2} disabled={saving || Boolean(outcome)} onChange={event => updateEnglish(key, defect.sourceId, "description", event.target.value)} onBlur={event => finishEnglishDescription(key, defect.sourceId, event.target.value)}/></label>
              {defect.needsReview && <>{defect.reviewReason && <p className={styles.reviewReason}>{defect.reviewReason}</p>}<label className={styles.reviewCheck}><input type="checkbox" checked={checkedEnglish.has(defectKey(room, defect.sourceId))} disabled={saving || Boolean(outcome)} onChange={event => setCheckedEnglish(current => { const next = new Set(current), reviewKey = defectKey(room, defect.sourceId); if (event.target.checked) next.add(reviewKey); else next.delete(reviewKey); return next; })}/><span>Check and confirm the English wording for this item.</span></label></>}
              <details className={styles.original}><summary>Original report details</summary><dl><div><dt>Item</dt><dd>{defect.originalItem}</dd></div><div><dt>Finding</dt><dd>{defect.originalFinding}</dd></div>{defect.originalAction && <div><dt>Source action / note</dt><dd>{defect.originalAction}</dd></div>}<div><dt>Source status</dt><dd>{defect.sourceStatus || "Not specified"}</dd></div>{defect.pmSourceResponsibility && <div><dt>Original PM responsibility</dt><dd>{defect.pmSourceResponsibility}</dd></div>}{defect.pmCorrectionReference && <div><dt>Source action register reference</dt><dd>{defect.pmCorrectionReference.sourceId} · Baru (not completed)</dd></div>}{defect.inspectionId && <div><dt>Inspection reference</dt><dd>{defect.inspectionId}</dd></div>}{defect.reportedDate && <div><dt>Reported date</dt><dd>{defect.reportedDate}</dd></div>}</dl>{defect.conflictingDetails?.map((detail, index) => <div className={styles.conflict} key={`${detail.pageNumber}:${index}`}><strong>Additional conflicting report entry · PDF page {detail.pageNumber}</strong><dl><div><dt>Item</dt><dd>{detail.originalItem}</dd></div><div><dt>Finding</dt><dd>{detail.originalFinding}</dd></div>{detail.originalAction && <div><dt>Source action / note</dt><dd>{detail.originalAction}</dd></div>}<div><dt>Source status</dt><dd>{detail.sourceStatus || "Not specified"}</dd></div></dl></div>)}</details>
              {defect.photos.length ? <div className={styles.photos}>{defect.photos.map((photo, index) => <SourcePhoto key={`${defect.sourceId}:${index}`} photo={photo} title={defect.title} onOpen={() => setZoom({ photo, title: defect.title })}/>)}</div> : <p className={styles.noPhoto}>No photo included for this item in the PDF.</p>}
            </article>)}
          </div>}
        </details>;
      })}</div>
      <div className={styles.footer}>
        {(created > 0 || skipped > 0) && <p role="status">{created - reopened - appended} room{created - reopened - appended === 1 ? "" : "s"} created{reopened > 0 ? ` · ${reopened} room${reopened === 1 ? "" : "s"} reopened` : ""}{appended > 0 ? ` · ${appended} existing room${appended === 1 ? "" : "s"} appended` : ""}{skipped ? ` · ${skipped} existing room${skipped === 1 ? "" : "s"} skipped` : ""}. {pending.length ? "Retry saves only the remaining selected rooms." : created ? "New inspection work is ready for assignment." : "Check the verification summary for skipped source records."}</p>}
        {sourceBlocked && <p className={styles.hint} role="alert">Selected source findings or existing references require review. Remove review-only items or deselect affected rooms before creating forms.</p>}
        {partialReinspection && <p className={styles.hint}>A Ready room requires the complete new inspection; restore removed findings or deselect that room.</p>}
        {partialAppend && <p className={styles.hint}>The approved outstanding findings must be appended together for each existing room. Restore removed findings or deselect that room.</p>}
        {reinspectionNeedsConfirmation && <p className={styles.hint}>Confirm reopening each existing Ready room before creating the new inspection work.</p>}
        {reviewNeeded && <p className={styles.hint}>Confirm the flagged English descriptions before creating forms.</p>}
        {invalidEnglish && <p className={styles.hint}>Every selected defect needs an English title and description.</p>}
        {oversizedRooms.length > 0 && <p className={styles.hint}>Select a smaller report for {oversizedRooms.map(room => room.roomNo).join(", ")}. Each room supports up to 50 defects and 20 photos.</p>}
        <button type="button" className="button" disabled={busy || !pending.length || sourceBlocked || partialReinspection || partialAppend || reviewNeeded || invalidEnglish || oversizedRooms.length > 0 || blockingErrors.length > 0 || sourceRoomNeedsConfirmation || reinspectionNeedsConfirmation || Boolean(reinspectionError)} onClick={() => void saveRooms()}>{saving ? <><LoaderCircle size={18} className={styles.spin}/>Creating Defect Forms…</> : `Create Defect Forms (${pending.length} room${pending.length === 1 ? "" : "s"})`}</button>
      </div>
      {summary && !saving && <section className={styles.verifySummary} aria-labelledby="checkout-pdf-verify-title">
        <div className={styles.verifyHeading}>
          <div><h4 id="checkout-pdf-verify-title">Import results · Verification</h4><p>{summary.totalRooms} rooms in this report · {summary.completeRooms.length} fully verified for import</p><p>This upload only; verification here does not indicate repair or cleaning completion.</p></div>
          <div className={roomsNeedingReview ? styles.reviewTotal : styles.reviewComplete} role="status"><strong>{roomsNeedingReview}</strong><span>Rooms needing review</span></div>
        </div>
        <div className={styles.verifyMetrics} aria-label="Import verification totals">
          <div aria-label="New rooms"><strong>{summary.createdRooms.length}</strong><span>Created</span></div>
          <div aria-label="Reopened rooms"><strong>{summary.reopenedRooms.length}</strong><span>Reopened</span></div>
          {summary.appendedRooms.length > 0 && <div aria-label="Appended existing rooms"><strong>{summary.appendedRooms.length}</strong><span>Appended</span></div>}
          <div aria-label="Previously saved rooms"><strong>{summary.alreadySavedRooms.length}</strong><span>Already saved</span></div>
          <div aria-label="Rooms not imported"><strong>{summary.pendingRooms.length}</strong><span>Not imported</span></div>
          <div aria-label="Partially imported rooms"><strong>{summary.partialRooms.length}</strong><span>Partially imported</span></div>
        </div>
        {summary.pendingRooms.length > 0 && <div className={styles.reviewGroup} aria-label="Rooms not imported list">
          <h5>Not imported ({summary.pendingRooms.length} room{summary.pendingRooms.length === 1 ? "" : "s"})</h5>
          <p className={styles.verifyHelp}>No complete source save was confirmed for these rooms in this upload.</p>
          <ul className={styles.reviewList}>{summary.pendingRooms.map(room => <li key={room.key}>
            <strong>Block {room.blockCode} · {room.roomNo}</strong><span>Review: {room.reasons.join(" · ")}</span>
            {room.outcome?.roomId && <a href={`/admin/checkouts/${room.outcome.roomId}`}>Open existing room</a>}
          </li>)}</ul>
        </div>}
        {summary.partialRooms.length > 0 && <div className={styles.reviewGroup} aria-label="Partially imported rooms list">
          <h5>Partially imported ({summary.partialRooms.length} room{summary.partialRooms.length === 1 ? "" : "s"} · {summary.partialItemCount} finding{summary.partialItemCount === 1 ? "" : "s"} to review)</h5>
          <p className={styles.verifyHelp}>These rooms already have saved findings. Review only the remaining items. Their full original pages are excluded from the pending rooms PDF to avoid repeating saved records.</p>
          <ul className={styles.reviewList}>{summary.partialRooms.map(room => <li key={room.key}>
            <strong>Block {room.blockCode} · {room.roomNo}</strong><span>Review: {room.reasons.join(" · ")}</span>
            <ul>{room.pendingItems.map(item => <li key={item.sourceId}><strong>{item.sourceId}</strong> · {item.title}<span>{item.reason}</span></li>)}</ul>
            {room.outcome?.roomId && <a href={`/admin/checkouts/${room.outcome.roomId}`}>Open saved room</a>}
          </li>)}</ul>
        </div>}
        {parsed.skippedRooms.length > 0 && <div className={styles.reviewGroup}>
          <h5>Skipped from source report ({parsed.skippedRooms.length})</h5>
          <p className={styles.verifyHelp}>Outside the supported room import; not included in the A/B verification totals.</p>
          <ul className={styles.reviewList}>{parsed.skippedRooms.map((room, index) => <li key={`${room.blockCode}:${room.roomNo}:${index}`}><strong>Block {room.blockCode} · {room.roomNo}</strong><span>{room.reason}</span></li>)}</ul>
        </div>}
        {roomsNeedingReview > 0 ? <div className={styles.exportActions}>
          {safeDownloadRooms.length > 0 && <>
            <button type="button" className="button" disabled={busy} onClick={() => void downloadPendingPdf()}>{exporting ? <><LoaderCircle size={18} className={styles.spin}/>Preparing PDF…</> : <><Download size={18}/>Download pending rooms PDF ({safeDownloadRooms.length} room{safeDownloadRooms.length === 1 ? "" : "s"})</>}</button>
            <p className={styles.verifyHelp}>Complete original PDF pages, including their original photos: {safeDownloadRooms.map(room => room.roomNo).join(", ")}. The download does not create any Defect Forms.</p>
          </>}
          {unsafeDownloadRooms.length > 0 && <p className={styles.verifyHelp}>A safe room-only PDF cannot be isolated or verified for {unsafeDownloadRooms.map(room => room.roomNo).join(", ")}. Their pages may include earlier saved records or other rooms. Use the original report for review instead.</p>}
          {(unsafeDownloadRooms.length > 0 || summary.partialRooms.length > 0 || exportError) && sourceFile.current && <button type="button" className="button secondary" disabled={busy} onClick={downloadOriginalForReview}><Download size={18}/>Download original report (review only)</button>}
          {exportError && <p className={styles.error} role="status">Pending PDF could not be prepared: {exportError}. The original report is still available for review.</p>}
          <p className={styles.verifyHelp}>Review or download these outstanding records before opening another PDF or leaving this page. This review list is available in the current preview only; saved Defect Forms are retained.</p>
        </div> : <p className={styles.verifyHelp}>No outstanding room findings in this supported report. Downloads are not needed.</p>}
      </section>}
    </>}
    {saving && <p className={styles.progress} role="status"><LoaderCircle size={20} className={styles.spin}/>{progress}</p>}
    {!reading && !saving && progress && <p className={styles.hint} role="status">{progress}</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {zoom && <PhotoDialog photo={zoom.photo} title={zoom.title} onClose={() => setZoom(null)}/>}
  </section>;
}


