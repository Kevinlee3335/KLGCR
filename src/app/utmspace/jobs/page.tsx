import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { loadUtmspaceJobs, utmspaceJobFilters } from "@/lib/utmspace-operations";
import { UtmspaceJobList } from "./job-list";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";
export const metadata = { title: "UTMSPACE Maintenance Jobs" };

export default async function UtmspaceJobsPage({searchParams}: {searchParams: Promise<Record<string,string | string[] | undefined>>}) {
  await requireRole(["utmspace_viewer"]);
  const filters = utmspaceJobFilters(await searchParams);
  const results = filters ? await loadUtmspaceJobs(await createClient(), filters) : null;
  return <UtmspaceJobList filters={filters} results={results} path="/utmspace/jobs"/>;
}
