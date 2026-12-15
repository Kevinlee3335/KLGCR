import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, jobStatuses, priorities, titleCase } from "@/lib/phase2";
import { StatusBadge } from "@/components/phase2-ui";
import { loadUtmspaceJobs, utmspaceJobFilters, utmspaceJobsHref, UTMSPACE_JOB_PAGE_SIZE, type UtmspaceJob } from "@/lib/utmspace-operations";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";
export const metadata = { title: "UTMSPACE Maintenance Jobs" };
const dateLabel = (value: string | null) => value ? formatDate(value) : "—";
const scheduledCheckout = (value: string) => new Date(value + "T00:00:00+08:00").toLocaleDateString("en-MY", {timeZone:"Asia/Kuala_Lumpur",day:"2-digit",month:"short",year:"numeric"});
function JobStatus({job}: {job: UtmspaceJob}) {
  return <span className="job-status-info"><StatusBadge value={job.status}/>{job.status === "waiting_checkout" && job.checkout_date && <small>Check-out: {scheduledCheckout(job.checkout_date)}</small>}</span>;
}

export default async function UtmspaceJobsPage({searchParams}: {searchParams: Promise<Record<string,string | string[] | undefined>>}) {
  await requireRole(["utmspace_viewer"]);
  const filters = utmspaceJobFilters(await searchParams);
  const results = filters ? await loadUtmspaceJobs(await createClient(), filters) : null;
  const rows = results?.rows ?? [];
  return <>
    <div className="section-head"><div><h2>Maintenance Jobs</h2><p className="subtle">Room defects · Block A &amp; B only · Read only</p></div></div>
    {!filters ? <p className="error" role="alert">Invalid filter. <Link href="/utmspace/jobs" prefetch={false}>Reset filters</Link></p> : <>
      <form method="get" action="/utmspace/jobs" className="panel filter-bar">
        <input name="search" aria-label="Search room, job or defect category" defaultValue={filters.search} maxLength={120} placeholder="Search A421, B511, job, category…" />
        <select name="block" aria-label="Block" defaultValue={filters.block}><option value="">Block A &amp; B</option><option value="A">Block A</option><option value="B">Block B</option></select>
        <select name="staff" aria-label="Staff" defaultValue={filters.staff} disabled={!results}><option value="">All staff</option>{filters.staff && !results?.staff.includes(filters.staff) && <option value={filters.staff}>{filters.staff}</option>}{results?.staff.map(staff => <option key={staff} value={staff}>{staff}</option>)}</select>
        <select name="status" aria-label="Status" defaultValue={filters.status}><option value="">All statuses</option>{jobStatuses.map(status => <option value={status} key={status}>{titleCase(status)}</option>)}</select>
        <select name="priority" aria-label="Priority" defaultValue={filters.priority}><option value="">All priorities</option>{priorities.map(priority => <option value={priority} key={priority}>{titleCase(priority)}</option>)}</select>
        <input name="date" aria-label="Work date" type="date" defaultValue={filters.date}/>
        <select name="sort" aria-label="Sort" defaultValue={filters.sort}><option value="newest">Newest first</option><option value="room">Room number</option></select>
        <button className="button" type="submit">Apply</button>
      </form>
      {!results ? <p className="error" role="alert">Could not load current maintenance jobs. Please refresh.</p>
        : <section className="panel list-panel">
          {!rows.length ? <div className="empty"><p>No matching room jobs.</p></div> :
            <>
              <div className="desktop-table admin-job-table admin-job-timeline-table" role="region" aria-label="Maintenance jobs table" tabIndex={0}>
                <table className="table"><thead><tr><th>Job / Defect category</th><th>Location</th><th>Staff</th><th>Status</th><th>Assigned</th><th>In Progress</th><th>Completed</th></tr></thead>
                  <tbody>{rows.map(row => <tr key={row.job_no}>
                    <td><strong style={{color:"#80651d"}}>{row.job_no}</strong><small className="subtle" style={{display:"block",marginTop:4}}>{row.category}</small></td><td>Block {row.block} · {row.room}</td>
                    <td>{row.staff || "—"}</td><td><JobStatus job={row}/></td>
                    <td>{dateLabel(row.assigned_at)}</td><td>{dateLabel(row.started_at)}</td><td>{dateLabel(row.completed_at)}</td>
                  </tr>)}</tbody></table>
              </div>
              <div className="mobile-cards">{rows.map(row => <article className="panel record-card" key={row.job_no}>
                <div className="record-head"><strong>{row.job_no}</strong><JobStatus job={row}/></div>
                <h3>Block {row.block} · {row.room}</h3><p>{row.category} · {row.staff || "Unassigned"}</p>
                <dl><dt>Assigned</dt><dd>{dateLabel(row.assigned_at)}</dd><dt>In Progress</dt><dd>{dateLabel(row.started_at)}</dd><dt>Completed</dt><dd>{dateLabel(row.completed_at)}</dd></dl>
              </article>)}</div>
            </>}
        </section>}
      {results && <nav className="pagination" aria-label="Job pages">
        {filters.page > 1 && <Link prefetch={false} className="button secondary button-link" href={utmspaceJobsHref(filters, filters.page - 1)}>Previous</Link>}
        <span>{results.total} matching jobs · Page {filters.page}</span>
        {filters.page * UTMSPACE_JOB_PAGE_SIZE < results.total && <Link prefetch={false} className="button secondary button-link" href={utmspaceJobsHref(filters, filters.page + 1)}>Next</Link>}
      </nav>}
    </>}
  </>;
}
