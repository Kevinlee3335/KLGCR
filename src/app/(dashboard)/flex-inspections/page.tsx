import { Suspense } from "react";
import { ClipboardList, FolderOpen } from "lucide-react";
import { loadAbInspectionGroups } from "@/lib/ab-inspection-catalog";
import { AppShell } from "@/components/app-shell";
import { FlexInspectionForm } from "@/components/flex-inspection-form";
import { FireSafetyCompletionDetails } from "@/components/fire-safety-completion-details";
import styles from "@/components/flex-inspection-form.module.css";
import { requireRole } from "@/lib/auth";
import { malaysiaDate } from "@/lib/checkout-occupancy-report";
import {
  FLEX_INSPECTION_PATH,
  FLEX_INSPECTION_ROLES,
  FLEX_INSPECTION_TITLE,
  isFlexPeriod,
} from "@/lib/flex-inspection";
import { loadFlexGroups } from "@/lib/flex-inspection-catalog";
import { flexInspectionMailRecipients } from "@/lib/flex-inspection-mail-settings";
import { FlexReviewPanel } from "@/components/flex-review-panel";
import type { FlexReviewer } from "@/lib/flex-inspection-review";
import { emptyFlexReview } from "@/lib/flex-inspection-review";
import { flexReviewer, isFlexPreview, loadFlexReview } from "@/lib/flex-inspection-review-store";
import { loadFlexInspection } from "@/lib/flex-inspection-store";

export default async function FlexInspectionsPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; scope?: string }>;
}) {
  const profile = await requireRole(FLEX_INSPECTION_ROLES);
  const { period: requestedPeriod, scope: requestedScope } = await searchParams;
  const scope = requestedScope === "ab" ? "ab" : "cd";
  const isAb = scope === "ab";
  const today = malaysiaDate();
  const currentPeriod = today.slice(0, 7);
  const period = typeof requestedPeriod === "string" && isFlexPeriod(requestedPeriod) && requestedPeriod <= currentPeriod
    ? requestedPeriod
    : currentPeriod;
  const preview = isFlexPreview();
  const reviewer = isAb ? null : flexReviewer(profile);
  return (
    <AppShell profile={profile} title={FLEX_INSPECTION_TITLE}>
      <div className={styles.inspectionNav}>
        <nav aria-label="Fire safety inspection blocks" className={styles.scopeTabs}>
          <a href={`${FLEX_INSPECTION_PATH}?scope=ab&period=${period}`} aria-current={isAb ? "page" : undefined}>
            <ClipboardList size={17} aria-hidden="true" /> Block A &amp; B
          </a>
          <a href={`${FLEX_INSPECTION_PATH}?period=${period}`} aria-current={isAb ? undefined : "page"}>
            <ClipboardList size={17} aria-hidden="true" /> Block C &amp; D
          </a>
        </nav>
        <a className={styles.archiveLink} href={`/documents/fire-safety-inspections/${scope}`}>
          <FolderOpen size={17} aria-hidden="true" /> Monthly PDF archive
        </a>
      </div>
      <div className="section-head">
        <div>
          <p className="eyebrow">{isAb ? "Block A & B" : "Block C & D · Flex"}</p>
          <h2>Monthly fire safety checklist</h2>
        </div>
        <form action={FLEX_INSPECTION_PATH} method="get" className="actions">
          {isAb ? <input type="hidden" name="scope" value={scope} /> : null}
          <label className="field">
            <span>Inspection month</span>
            <input type="month" name="period" required defaultValue={period} max={currentPeriod} />
          </label>
          <button type="submit" className="button secondary">Open month</button>
        </form>
      </div>
      <Suspense key={`${scope}-${period}`} fallback={<p className="subtle" role="status">Loading inspection checklist…</p>}>
        <Checklist scope={scope} period={period} today={today} preview={preview} reviewer={reviewer} />
      </Suspense>
    </AppShell>
  );
}


type InspectionContext = { scope: "ab" | "cd"; period: string; today: string; preview: boolean; reviewer: FlexReviewer | null };

async function Checklist({ scope, period, today, preview, reviewer }: InspectionContext) {
  const [groups, inspection] = await Promise.all([
    scope === "ab" ? loadAbInspectionGroups() : loadFlexGroups().catch(() => null),
    preview ? Promise.resolve({
      period, revision: 0, exceptions: {}, inspectionDate: null, inspectedByName: null, completedAt: null,
    }) : loadFlexInspection(period, scope).catch(() => null),
  ]);
  if (!groups || !inspection) {
    return <section className="panel" role="alert">Unable to load the inspection. Reload this page to try again.</section>;
  }
  return <FlexInspectionForm key={`${scope}-${period}`} scope={scope} groups={groups} inspection={inspection} today={today} preview={preview}
    completionDetails={!preview && inspection.completedAt ? <Suspense fallback={<p role="status">Loading linked Defect Forms…</p>}>
      <FireSafetyCompletionDetails scope={scope} period={period} />
    </Suspense> : undefined}
    verification={scope === "cd" ? <Suspense fallback={<p className="subtle" role="status">Loading verification…</p>}>
      <Verification scope={scope} period={period} completed={Boolean(inspection.completedAt)} today={today} preview={preview} reviewer={reviewer} />
    </Suspense> : undefined} />;
}

async function Verification({ period, completed, today, preview, reviewer }: InspectionContext & { completed: boolean }) {
  const [review, recipients, { flexInspectionSendDate }] = await Promise.all([
    completed ? loadFlexReview(period).catch(() => null) : emptyFlexReview,
    reviewer ? flexInspectionMailRecipients().catch(() => null) : null,
    import("@/lib/flex-inspection-mail-schedule"),
  ]);
  if (!review) return <p className="error" role="alert">Verification status could not be loaded. Refresh this page.</p>;
  const scheduledDate = flexInspectionSendDate(period);
  return <FlexReviewPanel period={period} initial={review} reviewer={reviewer} preview={preview}
    recipients={recipients} scheduledDate={scheduledDate > today ? scheduledDate : undefined} />;
}
