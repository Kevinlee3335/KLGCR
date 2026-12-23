import { formatDate, titleCase } from "@/lib/phase2";

export function JobKivNotice({ note, startedAt, previousStatus }: {
  note?: string | null;
  startedAt?: string | null;
  previousStatus?: string | null;
}) {
  return <section className="panel job-checkout-notice" aria-label="KIV – On Hold">
    <h3>KIV – On Hold</h3>
    <p>This job remains open and assigned. Wait until Super Admin resumes it before continuing the repair.</p>
    {note && <p><strong>Reason: </strong>{note}</p>}
    {startedAt && <p className="subtle">On hold since {formatDate(startedAt)}</p>}
    {previousStatus && <p className="subtle">Previous status: {titleCase(previousStatus)}</p>}
  </section>;
}
