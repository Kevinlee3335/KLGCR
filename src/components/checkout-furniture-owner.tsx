import { getCheckoutFurnitureOwnership } from "@/lib/checkout-furniture-ownership";
import styles from "./checkout-furniture-owner.module.css";

/** Advisory reference only: the Admin still chooses which reports to import. */
export function CheckoutFurnitureOwner({ blockCode, roomNo, originalItem, conflictingItems = [] }: {
  blockCode: string;
  roomNo: string;
  originalItem: string;
  conflictingItems?: string[];
}) {
  const owner = getCheckoutFurnitureOwnership(blockCode, roomNo, originalItem);
  const alternatives = conflictingItems.map(item => getCheckoutFurnitureOwnership(blockCode, roomNo, item));
  if ((owner || alternatives.some(Boolean)) && alternatives.some(item => item?.item !== owner?.item)) {
    return <div className={styles.owner} aria-label={`Furniture ownership needs review in ${roomNo}`}>
      <strong className={styles.label}>Ownership needs review</strong>
      <span>The source entries disagree on the item. Check the original report before deciding.</span>
    </div>;
  }
  if (!owner) return null;
  return <div className={styles.owner} aria-label={`Furniture ownership for ${owner.item} in ${roomNo}`}>
    <strong className={styles.label}>{owner.label}</strong>
    <span>{owner.item} · 2025 inventory reference
      {owner.status !== "unknown" && <> · KLG {owner.klgQuantity} · UTM SPACE {owner.utmspaceQuantity}</>}
    </span>
    {owner.status === "mixed" && <span>Both owners have this furniture type in this room. Check which item is affected.</span>}
    {owner.status === "unknown" && <span>Check ownership before deciding how to handle this report.</span>}
  </div>;
}
