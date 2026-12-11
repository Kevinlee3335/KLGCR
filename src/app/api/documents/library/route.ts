import { getSessionProfile } from "@/lib/auth";
import { emptyDocumentFilters } from "@/lib/document-library";
import { loadDocumentPage } from "@/lib/document-library.server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const profile = await getSessionProfile();
  const headers = { "Cache-Control": "private, no-store" };
  if (!profile || !["admin", "management_viewer", "maintenance_staff", "cleaner"].includes(profile.role)) {
    return Response.json({ error: "Sign in to view documents." }, { status: profile ? 403 : 401, headers });
  }
  const params = new URL(request.url).searchParams;
  const filters = { ...emptyDocumentFilters };
  for (const key of Object.keys(filters) as (keyof typeof filters)[]) filters[key] = params.get(key) ?? "";
  const page = Number(params.get("page") || "1");
  const selection = params.get("selection") === "1";
  if (!Number.isInteger(page) || page < 1 || page > 2147483647 || Object.values(filters).some(value => value.length > 4096)) {
    return Response.json({ error: "Invalid document filters." }, { status: 400, headers });
  }
  if (selection && profile.role !== "admin") return Response.json({ error: "Administrator access required." }, { status: 403, headers });
  const result = await loadDocumentPage(await createClient(), filters, page, selection);
  return Response.json(result, { status: result.error ? 500 : 200, headers });
}
