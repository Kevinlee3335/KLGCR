import { ArrowRight, CheckCircle2, ClipboardList, Clock3, PackageOpen, PlayCircle, ShieldAlert, UserX } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { loadUtmspaceJobs, loadUtmspaceMetrics, utmspaceJobFilters } from "@/lib/utmspace-operations";
import { UtmspaceJobList } from "./jobs/job-list";
import { UTMSPACE_ACTIVITY_METRICS, utmspaceActivityHref, type UtmspaceActivityMetric } from "@/lib/utmspace-activity";
import { DirectPageLink } from "@/components/direct-page-link";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";
export const metadata = { title: "UTMSPACE Dashboard" };

export default async function UtmspaceDashboard({searchParams}: {searchParams: Promise<Record<string,string | string[] | undefined>>}) {
  const profile = await requireRole(["utmspace_viewer"]);
  const filters = utmspaceJobFilters(await searchParams);
  const db = await createClient();
  // These independent AB-only projections share one authenticated client and run concurrently.
  const [metrics, jobs] = await Promise.all([
    loadUtmspaceMetrics(db), filters ? loadUtmspaceJobs(db, filters) : Promise.resolve(null),
  ]);
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat("en-GB", {timeZone:"Asia/Kuala_Lumpur",hour:"2-digit",hour12:false}).format(now));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const cards = [
    { metric: "new_complaints", icon: ShieldAlert, tone: "blue" },
    { metric: "intake_today", icon: ShieldAlert, tone: "blue" },
    { metric: "kiv_complaints", icon: Clock3, tone: "amber" },
    { metric: "tenant_not_available", icon: UserX, tone: "danger" },
    { metric: "today_jobs", icon: ClipboardList, tone: "gold" },
    { metric: "in_progress", icon: PlayCircle, tone: "violet" },
    { metric: "pending_material", icon: PackageOpen, tone: "amber" },
    { metric: "under_monitoring", icon: Clock3, tone: "purple" },
    { metric: "completed_today", icon: CheckCircle2, tone: "green" },
    { metric: "today_appointments", icon: Clock3, tone: "gold" },
  ] satisfies {metric:UtmspaceActivityMetric;icon:typeof ShieldAlert;tone:string}[];
  return <div className="admin-dashboard utm-dashboard">
    <section className="command-welcome">
      <div><p className="eyebrow">UTMSPACE · Block A &amp; B</p><h2>{greeting}, {profile.full_name.toUpperCase()}</h2><p className="subtle">{now.toLocaleDateString("en-MY",{timeZone:"Asia/Kuala_Lumpur",weekday:"long",day:"numeric",month:"long",year:"numeric"})}</p></div>
      <div className="command-time"><Clock3 size={17}/><span>{now.toLocaleTimeString("en-MY",{timeZone:"Asia/Kuala_Lumpur",hour:"numeric",minute:"2-digit",hour12:true})} MYT</span></div>
    </section>
    {!metrics ? <p className="error" role="alert">Could not load the current Block A &amp; B dashboard. Please refresh.</p>
      : <section className="admin-kpis" aria-label="Block A and B operational summary">
        {cards.map(({icon: Icon, metric, tone}) => {
          const card=UTMSPACE_ACTIVITY_METRICS[metric];
          return <DirectPageLink className={`kpi-card utm-kpi-link kpi-${tone}`} href={utmspaceActivityHref(metric)} key={metric}>
            <span aria-hidden="true" className="kpi-icon"><Icon size={20}/></span>
            <div style={{display:"flex",flexDirection:"column",alignItems:"flex-start",minWidth:0}}>
              <span className="kpi-title" style={{display:"block"}}>{card.title}</span>
              <strong style={{display:"block",fontSize:"1.8rem",lineHeight:1.1,marginTop:"5px"}}>{metrics[metric]}</strong>
              <small style={{display:"block",marginTop:"5px"}}>{card.subtitle}</small>
            </div>
            <ArrowRight aria-hidden="true" className="kpi-arrow" size={16}/>
          </DirectPageLink>;
        })}
      </section>}
    <UtmspaceJobList filters={filters} results={jobs} path="/utmspace"/>
  </div>;
}
