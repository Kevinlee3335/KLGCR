import { CheckCircle2, ClipboardList, Clock3, PackageOpen, PlayCircle, ShieldAlert, UserX } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { loadUtmspaceMetrics } from "@/lib/utmspace-operations";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";
export const metadata = { title: "UTMSPACE Dashboard" };

export default async function UtmspaceDashboard() {
  const profile = await requireRole(["utmspace_viewer"]);
  const metrics = await loadUtmspaceMetrics(await createClient());
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat("en-GB", {timeZone:"Asia/Kuala_Lumpur",hour:"2-digit",hour12:false}).format(now));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const cards = metrics ? [
    { title: "New Complaints", value: metrics.new_complaints, subtitle: "Needs triage", icon: ShieldAlert, tone: "blue" },
    { title: "Today's Complaints", value: metrics.intake_today, subtitle: "Received today · includes completed", icon: ShieldAlert, tone: "blue" },
    { title: "KIV Complaints", value: metrics.kiv_complaints, subtitle: "On hold · pending follow-up", icon: Clock3, tone: "amber" },
    { title: "Tenant Not Available", value: metrics.tenant_not_available, subtitle: "Needs rescheduling", icon: UserX, tone: "danger" },
    { title: "Today's Jobs", value: metrics.today_jobs, subtitle: "Scheduled work today", icon: ClipboardList, tone: "gold" },
    { title: "In Progress", value: metrics.in_progress, subtitle: "Active now", icon: PlayCircle, tone: "violet" },
    { title: "Pending Material", value: metrics.pending_material, subtitle: "Awaiting material", icon: PackageOpen, tone: "amber" },
    { title: "Under Monitoring", value: metrics.under_monitoring, subtitle: "Follow-up required", icon: Clock3, tone: "purple" },
    { title: "Completed Today", value: metrics.completed_today, subtitle: "Completed today", icon: CheckCircle2, tone: "green" },
    { title: "Today's Appointments", value: metrics.today_appointments, subtitle: "Scheduled visits", icon: Clock3, tone: "gold" },
  ] : [];
  return <div className="admin-dashboard">
    <section className="command-welcome">
      <div><p className="eyebrow">UTMSPACE · Block A &amp; B</p><h2>{greeting}, {profile.full_name.toUpperCase()}</h2><p className="subtle">{now.toLocaleDateString("en-MY",{timeZone:"Asia/Kuala_Lumpur",weekday:"long",day:"numeric",month:"long",year:"numeric"})}</p></div>
      <div className="command-time"><Clock3 size={17}/><span>{now.toLocaleTimeString("en-MY",{timeZone:"Asia/Kuala_Lumpur",hour:"numeric",minute:"2-digit",hour12:true})} MYT</span></div>
    </section>
    {!metrics ? <p className="error" role="alert">Could not load the current Block A &amp; B dashboard. Please refresh.</p>
      : <section className="admin-kpis" aria-label="Block A and B operational summary">
        {cards.map(({icon: Icon,...card}) => <article className={`kpi-card kpi-${card.tone}`} key={card.title}>
          <span aria-hidden="true" className="kpi-icon"><Icon size={20}/></span>
          <div style={{display:"flex",flexDirection:"column",alignItems:"flex-start",minWidth:0}}>
            <span className="kpi-title" style={{display:"block"}}>{card.title}</span>
            <strong style={{display:"block",fontSize:"1.8rem",lineHeight:1.1,marginTop:"5px"}}>{card.value}</strong>
            <small style={{display:"block",marginTop:"5px"}}>{card.subtitle}</small>
          </div>
        </article>)}
      </section>}
  </div>;
}
