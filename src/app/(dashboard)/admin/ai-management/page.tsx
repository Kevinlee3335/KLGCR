import { AppShell } from "@/components/app-shell";
import { AIManagementDashboard } from "@/components/ai-management";
import { requireRole } from "@/lib/auth";
import { loadManagementDashboard } from "@/lib/ai-management-store";

export const dynamic = "force-dynamic";

export default async function AIManagementPage({searchParams}: {searchParams?:Promise<{reportsPage?:string}>}) {
  // Never load the service-side shared report before checking the actual active profile.
  const profile = await requireRole(["admin"]);
  const isSuperAdmin = profile.is_super_admin === true && profile.username === "kevinlee3335";
  const data = await loadManagementDashboard(isSuperAdmin, Number((await searchParams)?.reportsPage ?? 1)).catch(() => null);
  return <AppShell title="AI Management" profile={profile}>
    <AIManagementDashboard data={data} isSuperAdmin={isSuperAdmin}/>
  </AppShell>;
}
