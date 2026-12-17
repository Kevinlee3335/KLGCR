import { checkoutStaffDefects, checkoutStaffNotes } from "@/lib/checkout-staff-view";
import { checkoutPdfDefectTitle } from "@/lib/checkout-pdf-import";
import { CheckoutPdfSource } from "@/components/checkout-pdf-source";
import { Suspense } from "react";
import { DirectPageLink } from "@/components/direct-page-link";
import { CheckoutDefectPicker } from "@/components/checkout-defect-picker";
import {CheckoutCompletionForm} from "@/components/checkout-photo-input";
import { RoomEvidence, RoomHistory } from "./room-sections";
import {notFound} from "next/navigation";import {AppShell} from "@/components/app-shell";import {requireRole} from "@/lib/auth";import {checkoutCurrentRoundDefects,checkoutProgress,isRepairDefect,checkoutStatusLabel,checkoutDefectStatusLabel,checkoutOccupancyExceptionNote,type CheckoutRoom} from "@/lib/checkouts";import {createClient} from "@/lib/supabase/server";import {completeCleaning,completeRectification,reportCleaningDefects} from "../actions";

export default async function Page({ params, searchParams }: { params: Promise<{id: string}>; searchParams: Promise<{error?: string}> }) {
  const profile = await requireRole(["maintenance_staff", "cleaner"]);
  const [{ id }, q, db] = await Promise.all([params, searchParams, createClient()]);
  const [{data: row}, {data: defects, error: defectsError}] = await Promise.all([
    db.from("checkout_rooms").select("id,reference_no,room_no,utmspace_defects,inspection_notes,status,assigned_to,cleaner_id,created_at,ready_at,reinspection_started_at,prior_ready_at,occupancy_exception,block:blocks!block_id(code),assignee:profiles!assigned_to(full_name),cleaner:profiles!cleaner_id(full_name)").is("deleted_at",null).eq("id",id).single(),
    db.from("checkout_defects").select("id,description,source,status,work_scope,created_at,utmspace_pdf_source").eq("checkout_room_id",id),
  ]);
  if (!row) notFound();
  const room = row as unknown as CheckoutRoom;
  const occupancyException = checkoutOccupancyExceptionNote(room);
  const staffRole = profile.role === "cleaner" ? "cleaner" : "maintenance_staff";
  if (profile.role === "cleaner" ? room.cleaner_id !== profile.id : room.assigned_to !== profile.id) notFound();
  const currentDefects = checkoutCurrentRoundDefects(defects ?? [], room.reinspection_started_at);
  const currentIds = new Set(currentDefects.map(d => d.id));
  const visibleDefects = checkoutStaffDefects(defects ?? [], staffRole);
  const inspectionNotes = checkoutStaffNotes(room.inspection_notes, staffRole, defects ?? []);
  const progress = checkoutProgress(currentDefects);
  return <AppShell profile={profile} title="Check-out Room"><div className="checkout-hero panel"><div><p className="eyebrow">{room.reference_no}</p><h2>Block {room.block?.code} · Room {room.room_no}</h2></div><span className={`status-badge status-${room.status}`}>{checkoutStatusLabel[room.status]}</span></div>{q.error&&<p className="error">{q.error}</p>}<div className="checkout-grid"><section className="panel"><h3>Defects to rectify</h3>{defectsError&&<p className="error">Unable to load room defects. Please refresh.</p>}<p className="subtle">Repair completion: {progress.percent}% · {progress.completed}/{progress.total} defects</p><div className="defect-list">{visibleDefects.map(d=><div key={d.id}><span className={`status-badge status-${checkoutDefectStatusLabel(d,room.status,room.prior_ready_at,occupancyException)==="Done"?"rectified":d.status}`}>{checkoutDefectStatusLabel(d,room.status,room.prior_ready_at,occupancyException)}</span><strong>{checkoutPdfDefectTitle(d)}</strong><small>{!currentIds.has(d.id) ? "Previous inspection · " : ""}{d.source.replaceAll("_"," ")}</small><CheckoutPdfSource value={d.utmspace_pdf_source}/></div>)}</div>{inspectionNotes&&<><h3>{room.reinspection_started_at ? "Recorded inspection notes" : "Inspection notes"}</h3><p>{inspectionNotes}</p></>}</section><section className="panel"><h3>Complete your stage</h3>{occupancyException&&<div role="note"><h4>Cleaning not performed — already occupied</h4><p>{occupancyException}</p></div>}{profile.role==="maintenance_staff"&&room.status==="rectification"&&<DirectPageLink className="button" href={`/staff/material-request?checkout=${id}`}>Request Material</DirectPageLink>}{profile.role==="maintenance_staff"&&room.status==="rectification"?<div className="checkout-repair-items"><p className="subtle">Update one defect at a time. Each submission saves only that defect.</p>{defects?.filter(d=>d.status==="open"&&isRepairDefect(d)).map(d=><details key={d.id} className="checkout-repair-item"><summary>{checkoutPdfDefectTitle(d)}</summary><CheckoutCompletionForm roomId={id} kind="completion" action={completeRectification.bind(null,id)} buttonLabel="Update this defect"><input type="hidden" name="rectifiedDefects" value={d.id}/><div className="field"><label htmlFor={`notes-${d.id}`}>Work completed</label><textarea id={`notes-${d.id}`} name="notes" required rows={3}/></div></CheckoutCompletionForm></details>)}<details className="checkout-batch-update"><summary>Update multiple defects together</summary><CheckoutCompletionForm roomId={id} kind="completion" action={completeRectification.bind(null,id)} buttonLabel="Update completed defects"><div className="field"><label>Mark completed defects (leave unfinished work unchecked)</label>{defects?.filter(d=>d.status==="open"&&isRepairDefect(d)).map(d=><label key={d.id} style={{display:"flex",alignItems:"center",gap:10,marginBottom:10}}><input type="checkbox" name="rectifiedDefects" value={d.id}/><span>{checkoutPdfDefectTitle(d)}</span></label>)}</div><div className="field"><label>Rectification notes</label><textarea name="notes" required rows={4}/></div></CheckoutCompletionForm></details></div>:profile.role==="cleaner"&&room.status==="cleaning"&&room.cleaner_id===profile.id?(
  <div className="checkout-cleaning-actions">
    <form action={completeCleaning.bind(null,id)}>
      <p className="subtle">Complete cleaning to mark this room ready for occupancy.</p>
      <button className="button">Complete Cleaning</button>
    </form>
    <details className="checkout-cleaning-report" open={Boolean(q.error)}>
      <summary className="button secondary">Report New Defect</summary>
      <form action={reportCleaningDefects.bind(null,id)}>
        <p className="subtle">Select what you found. The room will return to Admin for maintenance assignment.</p>
        <CheckoutDefectPicker name="cleanerDefects" required allowNoDefect={false} />
        <button className="button">Submit Defect Report</button>
      </form>
    </details>
  </div>
):<p className="subtle">{occupancyException?"No further access or work is assigned for this occupied room.":"Your work for this room is complete, or it is awaiting another team."}</p>}</section></div>
  <Suspense fallback={<p className="subtle" role="status">Loading photo evidence…</p>}><RoomEvidence db={db} id={id} role={staffRole} defects={defects ?? []} roomNotes={room.utmspace_defects} defectsAvailable={!defectsError}/></Suspense>
  <Suspense fallback={<p className="subtle" role="status">Loading room history…</p>}><RoomHistory db={db} id={id} role={staffRole} defects={defects ?? []}/></Suspense>
  </AppShell>;
}
