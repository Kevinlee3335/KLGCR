export type LibraryDocument = {
  id: string; file_name: string; size_bytes: number; created_at: string;
  category: string | null; effective_category: string;
};

export type DocumentLibrary = {
  documents: LibraryDocument[];
  counts: Record<string, number>;
  total: number;
  matched: number;
  page: number;
  pages: number;
  selection: string[] | null;
};

export type DocumentResult = { data: DocumentLibrary; error: null } | { data: null; error: string };
export type DocumentFilters = { category: string; block: string; level: string; format: string; search: string };
export const emptyDocumentFilters: DocumentFilters = { category: "", block: "", level: "", format: "", search: "" };
