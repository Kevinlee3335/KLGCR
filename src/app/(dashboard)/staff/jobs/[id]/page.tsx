/* eslint-disable @typescript-eslint/no-explicit-any */
import { ComplaintPhotoGallery } from "@/components/complaint-photo-gallery";
import { complaintPhotoUrls } from "@/lib/complaint-photo-source";
import { signEvidencePhotos } from "@/lib/evidence-urls";
import { DirectPageLink } from "@/components/direct-page-link";
import { JobCheckoutNotice } from "@/components/job-checkout-notice";
import { JobKivNotice } from "@/components/job-kiv-notice";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { JobWorkflowActions } from "@/components/job-workflow-actions";
import { PriorityBadge, StatusBadge } from "@/components/phase2-ui";
import { requireRole } from "@/lib/auth";
import { formatDate, type JobRow } from "@/lib/phase2";
import { createClient } from "@/lib/supabase/server";
import { ReporterInformation } from "@/components/reporter-information";
import { MaintenanceAppointment } from "@/components/maintenance-appointment";
import { AdminFollowUpNotice } from "@/components/staff-monitoring-follow-up";
import { staffJobReturnTo } from "@/lib/staff-job-return";
import { getAdminFollowUps } from "@/lib/staff-monitoring-follow-up";

const successMessages: Record<string, string> = { started: "Job started successfully.", completed: "Job completed successfully.", monitoring: "Monitoring details saved.", "pending-material": "Job marked as Pending Material.", resumed: "Job returned to In Progress.", "tenant-not-available": "Tenant not available recorded. The job remains open." };

export default async function StaffJob({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; success?: string; from?: string }> }) {
  const profile = await requireRole(["maintenance_staff"]); const { id } = await params; const query = await searchParams; const supabase = await createClient();
  const [{ data, error: jobError }, { data: materialRequests }, { followUps, error: followUpError }] = await Promise.all([
    supabase.from("maintenance_jobs").select("id,job_no,room_no,category,description,priority,status,assigned_to,assigned_at,updated_at,started_at,completed_at,action_taken,monitoring_note,monitoring_started_at,monitoring_review_at,pending_material_note,checkout_date,checkout_note,kiv_note,kiv_started_at,kiv_previous_status,block:blocks!maintenance_jobs_block_id_fkey(id,code),complaint:complaints!maintenance_jobs_complaint_id_fkey(id,source,photo_url,complaint_no,complainant_name,complainant_contact,reporter_name,reporter_phone,availability_date,availability_time,room_access_permission)").eq("id", id).single(),
    supabase.from("material_requests").select("id,request_no,status,created_at,items:material_request_items(requested_qty,issued_qty,item:inventory_items(item_code,description,unit))").eq("job_id", id).order("created_at", { ascending: false }),
    getAdminFollowUps(supabase, id),
  ]);
  if (jobError) throw new Error(`Failed to load maintenance job: ${jobError.message}`);
  if (!data) notFound();
  const job = data as unknown as JobRow;
  const isAssignedToViewer = job.assigned_to === profile.id;
  const returnTo = staffJobReturnTo(query.from, job.status);
  const success = query.success ? successMessages[query.success] : null;
  let hasActionableAppointment = false;
  let appointment: {appointment_date:string;appointment_time:string;status:string;remarks:string|null;staff:{full_name:string}|null}|null = null;
  if (job.complaint?.id) {
    const { data: appointmentRows } = await supabase.from("appointments")
      .select("appointment_date,appointment_time,status,remarks,staff:profiles!appointments_assigned_staff_fkey(full_name)")
      .eq("job_id", job.id)
      .not("status", "in", '("cancelled","no_show")')
      .order("created_at", { ascending: false })
      .limit(1);
    appointment = (appointmentRows?.[0] ?? null) as typeof appointment;
    hasActionableAppointment = Boolean(appointmentRows?.[0] && ["pending_confirmation", "confirmed"].includes(appointmentRows[0].status));
  }
  const completionResult=isAssignedToViewer&&job.status==="completed"?await supabase.from("maintenance_job_photos").select("id,storage_path").eq("job_id",id).order("created_at"):null;
  const completionPhotos=completionResult&&!completionResult.error?await signEvidencePhotos(supabase,"maintenance-evidence",completionResult.data||[]):[];
  const completionUrls=completionPhotos.flatMap(photo=>photo.url?[photo.url]:[]);
  return <AppShell profile={profile} title="Job Detail"><p><DirectPageLink className="text-link" href={returnTo}>← Back to list</DirectPageLink></p><div className="section-head"><div><p className="eyebrow">{job.job_no}</p><h2>Block {job.block?.code || "External Area"} · {job.room_no}</h2><p className="subtle">Assigned {formatDate(job.assigned_at)}{isAssignedToViewer ? " · Assigned to you" : " · Assigned to another maintenance staff (view only)"}</p></div><div className="actions"><PriorityBadge value={job.priority}/><StatusBadge value={job.status}/></div></div>{query.error && <p className="error">{query.error}</p>}{success && <p className="success">{success}</p>}
    {job.status === "waiting_checkout" && <JobCheckoutNotice date={job.checkout_date} note={job.checkout_note}/>}
    {job.status === "kiv" && <JobKivNotice note={job.kiv_note} startedAt={job.kiv_started_at} previousStatus={job.kiv_previous_status}/>}
    {(followUps.length > 0 || followUpError) && <section className="panel" aria-labelledby="admin-follow-up-heading" style={{ marginBottom: 18 }}>
      <h3 id="admin-follow-up-heading">Admin Follow-up</h3>
      {followUpError && <p className="error" role="alert">Unable to load Admin follow-up remarks. Please refresh.</p>}
      {followUps.map((followUp) => <article key={followUp.id} style={{ marginTop: 12 }}>
        <StatusBadge value={followUp.new_status}/>
        <AdminFollowUpNotice followUp={followUp}/>
      </article>)}
    </section>}
    <section className="panel detail-grid"><div><span>Complaint</span><strong>{job.complaint?.complaint_no}</strong></div><div><span>Category</span><strong>{job.category}</strong></div><div className="field-wide"><span>Description</span><p>{job.description}</p></div></section>{isAssignedToViewer&&job.complaint?.id&&<ComplaintPhotoGallery urls={complaintPhotoUrls(job.complaint.id,job.complaint.source,job.complaint.photo_url)} hasSource={Boolean(job.complaint.photo_url)}/>}{completionResult&&<ComplaintPhotoGallery heading="Maintenance completion photos" urls={completionUrls} hasSource={Boolean(completionResult.error||completionPhotos.some(photo=>photo.signError))} emptyText={completionResult.error||completionPhotos.some(photo=>photo.signError)?"Completion photos temporarily unavailable.":"No completion photos recorded."}/>}<ReporterInformation name={job.complaint?.reporter_name || job.complaint?.complainant_name} phone={job.complaint?.reporter_phone || job.complaint?.complainant_contact} availabilityDate={job.complaint?.availability_date} availabilityTime={job.complaint?.availability_time} roomAccessPermission={job.complaint?.room_access_permission}/><MaintenanceAppointment appointment={appointment}/>{(job.action_taken || job.monitoring_note || job.pending_material_note) && <section className="job-notes job-note-grid">{job.action_taken && <article className="panel"><h3>Action Taken</h3><p>{job.action_taken}</p>{job.completed_at && <small className="subtle">Completed {formatDate(job.completed_at)}</small>}</article>}{job.monitoring_note && <article className="panel"><h3>Monitoring Note</h3><p>{job.monitoring_note}</p>{job.monitoring_review_at && <small className="subtle">Review {formatDate(job.monitoring_review_at)}</small>}</article>}{job.pending_material_note && <article className="panel"><h3>Material Needed</h3><p>{job.pending_material_note}</p></article>}</section>}{isAssignedToViewer && (job.status === "in_progress" || job.status === "pending_material") && <p><DirectPageLink className="button" href={`/staff/material-request?job=${id}`}>Request Material</DirectPageLink></p>}{isAssignedToViewer && (materialRequests || []).length > 0 && <section className="panel list-panel"><h3>Material Requests</h3>{(materialRequests || []).map((request: any) => <div className="list-row" key={request.id}><div><div className="actions"><strong>{request.request_no}</strong><span className="badge">{request.status}</span></div>{(request.items || []).map((row: any, index: number) => <p key={`${request.id}-${index}`}>{row.item?.item_code} · {row.item?.description} — Requested {row.requested_qty} {row.item?.unit || ""}{row.issued_qty ? ` · Issued ${row.issued_qty}` : ""}</p>)}</div></div>)}</section>}{isAssignedToViewer && <JobWorkflowActions jobId={id} status={job.status} checkoutDate={job.checkout_date} monitoringNote={job.monitoring_note} hasActionableAppointment={hasActionableAppointment} returnTo={returnTo}/>}</AppShell>;
}
