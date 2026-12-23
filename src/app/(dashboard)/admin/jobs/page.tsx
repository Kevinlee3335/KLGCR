import { Suspense, type ReactNode } from "react";
import { parseRoomSearch, roomSearchFilter } from "@/lib/room-search";
import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { JobList } from "@/components/phase2-ui";
import { ColumnFilter, StatusColumnFilter, TimelineDateColumnFilter, type PreservedValue } from "@/components/status-column-filter";
import { requireRole } from "@/lib/auth";
import { formatDate, jobStatuses, priorities, titleCase, type JobRow } from "@/lib/phase2";
import { createClient } from "@/lib/supabase/server";

const PAGE_SIZE = 50;
const jobSortOptions = [
  ["work_date:asc", "Work date · Ascending"],
  ["work_date:desc", "Work date · Descending"],
  ["created_at:asc", "Created time · Ascending"],
  ["created_at:desc", "Created time · Descending"],
  ["status:asc", "Status · Ascending (A–Z)"],
  ["status:desc", "Status · Descending (Z–A)"],
] as const;

const jobStatusOptions = jobStatuses.map((status) => ({ value: status, label: titleCase(status) }));

function selectedJobSort(filters: Record<string, string | undefined>) {
  if (jobSortOptions.some(([value]) => value === filters.sort)) {
    const [sortBy, direction] = filters.sort!.split(":");
    return { value: filters.sort!, sortBy, ascending: direction === "asc" };
  }

  const sortBy = ["work_date", "created_at", "status"].includes(filters.sortBy || "") ? filters.sortBy! : "created_at";
  const ascending = filters.sortOrder === "asc";
  return { value: `${sortBy}:${ascending ? "asc" : "desc"}`, sortBy, ascending };
}

function selectedJobStatuses(filters: Record<string, string | undefined>) {
  const checkedStatuses = jobStatuses.filter((status) => filters[`status_${status}`] === status);
  if (checkedStatuses.length) return checkedStatuses as string[];
  return jobStatuses.includes(filters.status as typeof jobStatuses[number]) ? [filters.status!] : [];
}

type ArchivedComplaintRow = {
  id: string;
  complaint_no: string;
  block_id: number | null;
  room_no: string | null;
  category: string | null;
  description: string | null;
  priority: string;
  submitted_at: string | null;
  deleted_at?: string | null;
  deleted_by_name?: string | null;
};

function malaysiaToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

type Filters = Record<string, string | undefined>;
type Option = { value: string; label: string };
type Options = Promise<Option[]>;
type RowResult = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;

export default async function JobsPage({ searchParams }: { searchParams: Promise<Filters> }) {
  const [profile, filters] = await Promise.all([requireRole(["admin", "management_viewer"]), searchParams]);
  return <AppShell profile={profile} title="Maintenance Jobs">
    <div className="section-head"><div><h2>Maintenance jobs</h2><p className="subtle">All approved and assigned operational work.</p></div></div>
    <Suspense key={JSON.stringify(filters)} fallback={<p className="subtle" role="status">Loading maintenance jobs…</p>}>
      <JobsWorkspace filters={filters}/>
    </Suspense>
  </AppShell>;
}

async function JobsWorkspace({ filters: input }: { filters: Filters }) {
  const filters = { ...input };
  const supabase = await createClient();
  const roomSearch = parseRoomSearch(filters.search);
  const blocksQuery = Promise.resolve(supabase.from("blocks").select("id,code").order("code"));
  const staffQuery = Promise.resolve(supabase.from("profiles").select("id,full_name").eq("role", "maintenance_staff").eq("is_active", true).order("full_name"));
  if (roomSearch) {
    const { data: searchBlocks, error: blockError } = await blocksQuery;
    if (blockError) throw new Error(blockError.message);
    const block = searchBlocks?.find(row => row.code.toUpperCase() === roomSearch.blockCode);
    // An unknown block must never broaden the search to other buildings.
    filters.block = block ? String(block.id) : "00000000-0000-0000-0000-000000000000";
  }
  const page = Math.max(1, Number(filters.page) || 1);
  const today = malaysiaToday();
  const archiveStatus = ["rejected","deleted"].includes(filters.status || "") ? filters.status! : "";
  const archive = Boolean(archiveStatus);
  const selectedStatuses = selectedJobStatuses(filters);
  const statusesShownInMenu = selectedStatuses.length ? selectedStatuses : [...jobStatuses];
  const sort = selectedJobSort(filters);
  const { sortBy, ascending } = sort;
  const archiveFields = archiveStatus === "deleted"
    ? "id,complaint_no,block_id,room_no,category,description,priority,submitted_at,deleted_at,deleted_by_name"
    : "id,complaint_no,block_id,room_no,category,description,priority,submitted_at";
  let archiveQuery = supabase.from(archiveStatus === "deleted" ? "deleted_complaints" : "complaints").select(archiveFields);
  if (archiveStatus === "rejected") archiveQuery = archiveQuery.eq("status","rejected");
  if (filters.block) archiveQuery = archiveQuery.eq("block_id",filters.block);
  if (filters.priority) archiveQuery = archiveQuery.eq("priority",filters.priority);
  if (filters.date) archiveQuery = archiveQuery.gte("submitted_at",`${filters.date}T00:00:00+08:00`).lt("submitted_at",`${filters.date}T23:59:59.999+08:00`);
  if (roomSearch) archiveQuery = archiveQuery.or(roomSearchFilter(roomSearch));
  else if (filters.search) { const term = JSON.stringify(`%${filters.search}%`); archiveQuery=archiveQuery.or(`complaint_no.ilike.${term},room_no.ilike.${term},description.ilike.${term}`); }
  archiveQuery = archiveQuery.order(archiveStatus === "deleted" && sortBy === "created_at" ? "deleted_at" : "submitted_at", { ascending });
  let query = supabase.from("maintenance_jobs").select("id,job_no,room_no,category,description,priority,status,checkout_date,assigned_at,started_at,completed_at,block:blocks!block_id(code),assignee:profiles!assigned_to(full_name)");
  if (filters.scope === "today-active") query = query.eq("scheduled_for", today).in("status", ["assigned", "in_progress", "pending_material", "under_monitoring", "waiting_checkout"]);
  if (filters.scope === "completed-today") query = query.eq("status", "completed").gte("completed_at", `${today}T00:00:00+08:00`).lt("completed_at", `${today}T23:59:59.999+08:00`);
  if (filters.scope === "completion-photos") query = query.eq("status", "completed").gte("completed_at", "2026-09-27T00:00:00+08:00");
  if (filters.scope === "outstanding") query = query.in("status", ["assigned", "in_progress", "pending_material", "under_monitoring", "waiting_checkout", "kiv"]);
  if (filters.block === "external") query = query.is("block_id", null);
  else if (filters.block) query = query.eq("block_id", filters.block);
  if (filters.staff === "unassigned") query = query.is("assigned_to", null);
  else if (filters.staff) query = query.eq("assigned_to", filters.staff);
  if (selectedStatuses.length) query = query.in("status", selectedStatuses);
  if (filters.priority) query = query.eq("priority", filters.priority);
  if (filters.date) query = query.eq("scheduled_for", filters.date);
  if (filters.assignedDate) query = query.gte("assigned_at", `${filters.assignedDate}T00:00:00+08:00`).lt("assigned_at", `${filters.assignedDate}T23:59:59.999+08:00`);
  if (filters.startedDate) query = query.gte("started_at", `${filters.startedDate}T00:00:00+08:00`).lt("started_at", `${filters.startedDate}T23:59:59.999+08:00`);
  if (filters.completedDate) query = query.gte("completed_at", `${filters.completedDate}T00:00:00+08:00`).lt("completed_at", `${filters.completedDate}T23:59:59.999+08:00`);
  if (roomSearch) query = query.or(roomSearchFilter(roomSearch));
  else if (filters.search) query = query.or(`job_no.ilike.%${filters.search}%,room_no.ilike.%${filters.search}%,description.ilike.%${filters.search}%`);
  if (sortBy === "work_date") query = query.order("scheduled_for", { ascending, nullsFirst: false });
  else query = query.order(sortBy, { ascending });
  query = query.range((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const blockOptions = blocksQuery.then(({ data }) => (data || []).map(block => ({ value: String(block.id), label: `Block ${block.code}` })));
  const staffOptions = staffQuery.then(({ data }) => (data || []).map(member => ({ value: member.id, label: member.full_name })));
  const sharedFilters: PreservedValue[] = [
    { name: "search", value: filters.search },
    { name: "block", value: filters.block },
    { name: "staff", value: filters.staff },
    { name: "priority", value: filters.priority },
    { name: "date", value: filters.date },
    { name: "assignedDate", value: filters.assignedDate },
    { name: "startedDate", value: filters.startedDate },
    { name: "completedDate", value: filters.completedDate },
    ...selectedStatuses.map((status) => ({ name: `status_${status}`, value: status })),
  ];
  const preservedExcept = (name: string) => sharedFilters.filter((item) => item.name !== name);
  const statusFilter = <StatusColumnFilter
    action="/admin/jobs"
    statusOptions={jobStatusOptions}
    selectedStatuses={statusesShownInMenu}
    sortOptions={jobSortOptions.map(([value, label]) => ({ value, label }))}
    selectedSort={sort.value}
    preserved={sharedFilters.filter((item) => !item.name.startsWith("status_"))}
  />;
  const columnFilters = {
    location: <Suspense fallback="Location"><JobColumn label="Location" name="block" options={blockOptions} extra={{ value: "external", label: "External Area" }} selectedValue={filters.block} preserved={preservedExcept("block")}/></Suspense>,
    staff: <Suspense fallback="Staff"><JobColumn label="Staff" name="staff" options={staffOptions} extra={{ value: "unassigned", label: "Unassigned" }} selectedValue={filters.staff} preserved={preservedExcept("staff")}/></Suspense>,
    assigned: <TimelineDateColumnFilter label="Assigned" action="/admin/jobs" name="assignedDate" selectedDate={filters.assignedDate} preserved={preservedExcept("assignedDate")} />,
    inProgress: <TimelineDateColumnFilter label="In Progress" action="/admin/jobs" name="startedDate" selectedDate={filters.startedDate} preserved={preservedExcept("startedDate")} />,
    completed: <TimelineDateColumnFilter label="Completed" action="/admin/jobs" name="completedDate" selectedDate={filters.completedDate} preserved={preservedExcept("completedDate")} />,
  };

  return <>
    <JobFilters filters={filters} blockOptions={blockOptions} staffOptions={staffOptions} archiveStatus={archiveStatus} selectedStatuses={selectedStatuses} sort={sort.value}/>
    <Suspense fallback={<p className="subtle" role="status">Loading maintenance jobs…</p>}>
      <JobResults result={archive ? archiveQuery.range((page - 1) * PAGE_SIZE, page * PAGE_SIZE) : query}
        filters={filters} blockOptions={blockOptions} archiveStatus={archiveStatus} statusFilter={statusFilter} columnFilters={columnFilters} page={page}/>
    </Suspense>
  </>;
}

async function JobColumn({ label, name, options, extra, selectedValue, preserved }: {
  label: string; name: string; options: Options; extra: Option; selectedValue?: string; preserved: PreservedValue[];
}) {
  const choices = await options;
  return <ColumnFilter label={label} action="/admin/jobs" name={name} selectedValue={selectedValue}
    options={name === "staff" ? [extra, ...choices] : [...choices, extra]} preserved={preserved}/>;
}

function JobFilterSelect({ name, options, selected, disabled = false }: {
  name: "block" | "staff"; options: Options; selected?: string; disabled?: boolean;
}) {
  const label = name === "block" ? "Block" : "Staff";
  async function LoadedSelect() {
    const choices = await options;
    return <select aria-label={label} disabled={disabled} name={name} defaultValue={selected || ""}>
      <option value="">{name === "block" ? "All blocks" : "All staff"}</option>
      {choices.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
    </select>;
  }

  return <Suspense fallback={<>
    {selected && !disabled && <input type="hidden" name={name} value={selected}/>}
    <select aria-label={label} disabled><option>{name === "block" ? "Loading blocks…" : "Loading staff…"}</option></select>
  </>}>
    <LoadedSelect/>
  </Suspense>;
}

function JobFilters({ filters, blockOptions, staffOptions, archiveStatus, selectedStatuses, sort }: {
  filters: Filters; blockOptions: Options; staffOptions: Options; archiveStatus: string; selectedStatuses: string[]; sort: string;
}) {
  const archive = Boolean(archiveStatus);
  return (
    <form className="panel filter-bar">
      <input name="search" defaultValue={filters.search} placeholder="Search A421, B511, job, description…" />
      <JobFilterSelect name="block" options={blockOptions} selected={filters.block}/>
      <JobFilterSelect name="staff" options={staffOptions} selected={filters.staff} disabled={archive}/>
      {archiveStatus && <input type="hidden" name="status" value={archiveStatus} />}
      {!archive && selectedStatuses.map((status) => <input key={status} type="hidden" name={`status_${status}`} value={status} />)}
      <input type="hidden" name="sort" value={sort} />
      {filters.assignedDate && <input type="hidden" name="assignedDate" value={filters.assignedDate} />}
      {filters.startedDate && <input type="hidden" name="startedDate" value={filters.startedDate} />}
      {filters.completedDate && <input type="hidden" name="completedDate" value={filters.completedDate} />}
      <select name="priority" defaultValue={filters.priority || ""}><option value="">All priorities</option>{priorities.map((priority) => <option key={priority} value={priority}>{titleCase(priority)}</option>)}</select>
      <input type="date" name="date" defaultValue={filters.date} />
      <button className="button">Apply</button>
    </form>
  );
}

async function JobResults({ result, filters, blockOptions, archiveStatus, statusFilter, columnFilters, page }: {
  result: RowResult; filters: Filters; blockOptions: Options; archiveStatus: string;
  statusFilter: ReactNode; columnFilters: NonNullable<Parameters<typeof JobList>[0]["columnFilters"]>; page: number;
}) {
  const [records, blocks] = await Promise.all([result, archiveStatus ? blockOptions : []]);
  const { data, error } = records;
  const rows = (data || []).slice(0, PAGE_SIZE);
  const hasNext = (data?.length || 0) > PAGE_SIZE;
  const pageHref = (target: number) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => { if (value && key !== "page") params.set(key, value); });
    params.set("page", String(target));
    return `/admin/jobs?${params}`;
  };
  return <>
    <section className="panel list-panel">{error ? <p className="error">{error.message}</p> : archiveStatus ? <>
      <p className="subtle">{archiveStatus === "deleted" ? "Deleted complaints retained from this update onward." : "Rejected complaints have no assigned maintenance job."}</p>
      <table className="table"><thead><tr><th>Complaint</th><th>Location</th><th>Defect</th><th>Status</th>{archiveStatus === "deleted" && <><th>Deleted by</th><th>Deleted</th></>}</tr></thead><tbody>{(rows as ArchivedComplaintRow[]).map((row) => <tr key={row.id}><td>{archiveStatus === "rejected" ? <Link prefetch={false} href={`/admin/complaints/${row.id}`}>{row.complaint_no}</Link> : row.complaint_no}</td><td>{blocks.find(block => block.value === String(row.block_id))?.label || "Block"} · {row.room_no}</td><td>{row.category} — {row.description}</td><td>{titleCase(archiveStatus)}</td>{archiveStatus === "deleted" && <><td>{row.deleted_by_name || "—"}</td><td>{row.deleted_at ? formatDate(row.deleted_at) : "—"}</td></>}</tr>)}</tbody></table>
      {!rows.length && <p>No matching records.</p>}
    </> : <JobList rows={rows as JobRow[]} statusFilter={statusFilter} columnFilters={columnFilters} compactDesktopColumns />}</section>
    {(page > 1 || hasNext) && <nav className="pagination" aria-label="Job pages">{page > 1 && <Link className="button secondary button-link" href={pageHref(page - 1)}>Previous</Link>}<span>Page {page}</span>{hasNext && <Link className="button secondary button-link" href={pageHref(page + 1)}>Next</Link>}</nav>}
  </>;
}
