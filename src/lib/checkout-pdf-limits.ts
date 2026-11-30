// Keep file selection, the reader and their displayed limits in sync without
// loading the PDF parser before the user chooses a report.
export const MAX_CHECKOUT_PDF_MB = 300;
export const MAX_CHECKOUT_PDF_BYTES = MAX_CHECKOUT_PDF_MB * 1024 * 1024;
