import { WhatsAppPhoneLink } from "@/components/whatsapp-phone-link";
import { Suspense } from "react";
import { historyPage, historyPageSize, HistoryNavigation } from "../history-navigation";
import { DirectPageLink } from "@/components/direct-page-link";
import { AppShell } from "@/components/app-shell";
import { requireRole } from "@/lib/auth";
import { titleCase } from "@/lib/phase2";
import { createClient } from "@/lib/supabase/server";

type AppointmentRow = {
  id: string;
  job_id: string | null;
  appointment_date: string;
  appointment_time: string;
  status: string;
  assigned_staff: string;
  remarks: string | null;
  job: { job_no: string } | null;
  complaint: {
    complaint_no: string;
    room_no: string;
    complainant_name: string | null;
    complainant_contact: string | null;
    reporter_name: string | null;
    reporter_phone: string | null;
    room_access_permission: string | null;
    block: { code: string } | null;
  } | null;
  staff: { full_name: string } | null;
};

export default async function StaffAppointments({ searchParams }: { searchParams?: Promise<{ page?: string }> }) {
  const profile = await requireRole(["maintenance_staff"]);
  const page = historyPage((await searchParams)?.page);
  return <AppShell profile={profile} title="Appointments"><div className="section-head"><div><h2>Maintenance Appointments</h2><p className="subtle">Scheduled visits across the maintenance team.</p></div></div><Suspense fallback={<p className="subtle" role="status">Loading appointments…</p>}><Appointments userId={profile.id} page={page}/></Suspense></AppShell>;
}

async function Appointments({ userId, page }: { userId: string; page: number }) {
  const supabase = await createClient();
  const offset = (page - 1) * historyPageSize;
  // Maintenance staff can read team appointment reports; only the assigned
  // staff member can update its linked job.
  const { data, error } = await supabase.from("appointments")
    .select("id,job_id,appointment_date,appointment_time,status,assigned_staff,remarks,job:maintenance_jobs!appointments_job_id_fkey(job_no),complaint:complaints!appointment_complaint_id_fkey(complaint_no,room_no,complainant_name,complainant_contact,reporter_name,reporter_phone,room_access_permission,block:blocks!complaints_block_id_fkey(code)),staff:profiles!appointments_assigned_staff_fkey(full_name)")
    .order("appointment_date", { ascending: false })
    .order("appointment_time", { ascending: false }).order("id").range(offset, offset + historyPageSize);
  const appointments = (data || []).slice(0, historyPageSize) as unknown as AppointmentRow[];

  return <section className="panel list-panel">{error ? <p className="error">{error.message}</p> : !appointments.length ? <p className="subtle">No scheduled appointments.</p> : <div className="table-wrap"><table className="table"><thead><tr><th>Job / Complaint</th><th>Block</th><th>Room</th><th>Maintenance Date</th><th>Maintenance Time</th><th>Reporter</th><th>Phone Number</th><th>Room Access Permission</th><th>Assigned Staff</th><th>Status</th><th>Remarks</th></tr></thead><tbody>{appointments.map((appointment) => <tr key={appointment.id}><td>{appointment.job_id ? <><strong>{appointment.job?.job_no || "Job"}</strong><small> · {appointment.complaint?.complaint_no || "No complaint reference"}</small><br/><DirectPageLink className="text-link" href={`/staff/jobs/${appointment.job_id}?from=${encodeURIComponent(page === 1 ? "/staff/appointments" : `/staff/appointments?page=${page}`)}`}>View Job</DirectPageLink></> : appointment.complaint?.complaint_no || "—"}</td><td>{appointment.complaint?.block?.code || "External Area"}</td><td>{appointment.complaint?.room_no || "—"}</td><td>{appointment.appointment_date}</td><td>{appointment.appointment_time.slice(0, 5)}</td><td>{appointment.complaint?.reporter_name || appointment.complaint?.complainant_name || "Not provided"}</td><td><WhatsAppPhoneLink phone={appointment.complaint?.reporter_phone || appointment.complaint?.complainant_contact} fallback="Not provided"/></td><td>{appointment.complaint?.room_access_permission ? titleCase(appointment.complaint.room_access_permission) : "Not provided"}</td><td>{appointment.staff?.full_name || (appointment.assigned_staff === userId ? "Assigned to you" : "Assigned to another maintenance staff")}</td><td><span className={`status-badge status-${appointment.status}`}>{titleCase(appointment.status)}</span></td><td>{appointment.remarks || "—"}</td></tr>)}</tbody></table></div>}{!error && <HistoryNavigation path="/staff/appointments" page={page} more={(data?.length ?? 0) > historyPageSize}/>}</section>;
}
