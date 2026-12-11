import type { createClient } from "@/lib/supabase/server";
import { type DocumentFilters, type DocumentResult, emptyDocumentFilters } from "@/lib/document-library";

export async function loadDocumentPage(
  db: Awaited<ReturnType<typeof createClient>>,
  filters: DocumentFilters = emptyDocumentFilters,
  page = 1, selection = false,
): Promise<DocumentResult> {
  const { data, error } = await db.rpc("document_library_page", {
    p_category: filters.category, p_block: filters.block, p_level: filters.level,
    p_format: filters.format, p_search: filters.search, p_page: page, p_selection: selection,
  });
  return error || !data ? { data: null, error: error?.message ?? "Unable to read archive." } : { data, error: null };
}
