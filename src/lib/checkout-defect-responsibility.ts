import { getCheckoutFurnitureOwnership, type CheckoutFurnitureOwnership } from "./checkout-furniture-ownership";
import { isHousekeepingDefect, isRepairDefect, type CheckoutDefectWorkScope } from "./checkouts";
import { getCheckoutPdfConfirmedFinding, type ConfirmedCheckoutPdfSource } from "./checkout-pdf-confirmed-findings";

export type CheckoutDefectResponsibility = {
  scope: CheckoutDefectWorkScope;
  ownership: CheckoutFurnitureOwnership | null;
  needsOwnershipReview: boolean;
  reason?: string;
};

/** PDF source item + room reference decide ownership, never the edited English title. */
export function getCheckoutDefectResponsibility(blockCode: string, roomNo: string, defect: ConfirmedCheckoutPdfSource & {
  description: string;
  originalItem: string;
  conflictingDetails?: { originalItem: string }[];
}): CheckoutDefectResponsibility {
  const ownership = getCheckoutFurnitureOwnership(blockCode, roomNo, defect.originalItem);
  const confirmed = getCheckoutPdfConfirmedFinding(blockCode, roomNo, defect);
  if (confirmed) return { scope: confirmed.scope, ownership, needsOwnershipReview: false, reason: confirmed.approvedReason };
  // Cleaning remains KLG housekeeping even when UTM SPACE owns the furniture.
  if (isHousekeepingDefect(defect)) return { scope: "housekeeping", ownership, needsOwnershipReview: false };
  // Ignore any incoming work_scope when deriving the trusted decision.
  if (!isRepairDefect({ description: defect.description })) return { scope: "none", ownership, needsOwnershipReview: false };

  const alternatives = (defect.conflictingDetails || []).map(detail =>
    getCheckoutFurnitureOwnership(blockCode, roomNo, detail.originalItem));
  const conflict = (ownership || alternatives.some(Boolean)) && alternatives.some(owner => owner?.item !== ownership?.item);
  if (conflict) return { scope: "maintenance", ownership, needsOwnershipReview: true,
    reason: "The source entries disagree on the furniture item. Check ownership before deciding." };
  if (ownership?.status === "utmspace") return { scope: "utmspace_reference", ownership, needsOwnershipReview: false,
    reason: "UTM SPACE furniture repair or replacement is retained as a source reference, outside KLG work." };
  if (ownership?.status === "mixed" || ownership?.status === "unknown") return { scope: "maintenance", ownership, needsOwnershipReview: true,
    reason: ownership.status === "mixed" ? "Both owners have this furniture type in the room. Check which item is affected."
      : "Ownership is not recorded for this furniture item. Keep the finding for review." };
  return { scope: "maintenance", ownership, needsOwnershipReview: false };
}
