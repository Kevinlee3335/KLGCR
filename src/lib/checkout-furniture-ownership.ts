import reference from "./checkout-furniture-reference.json";

/** Order of each owner's reference quantities in the approved A/B inspection. */
export const CHECKOUT_FURNITURE_ITEMS = ["Divan", "Mattress", "Chair", "Wardrobe", "Bookshelf"] as const;
type CatalogItem = (typeof CHECKOUT_FURNITURE_ITEMS)[number];
export type CheckoutFurnitureItem = CatalogItem | "Table";
export type CheckoutFurnitureOwnership = {
  item: CheckoutFurnitureItem;
  roomNo: string;
  status: "klg" | "utmspace" | "mixed" | "unknown";
  label: "Under KLG" | "Under UTM SPACE" | "KLG & UTM SPACE" | "Ownership not recorded";
  /** Historical inventory reference quantities, not a current asset count. */
  klgQuantity: number | null;
  utmspaceQuantity: number | null;
};

const aliases: Record<string, CheckoutFurnitureItem> = {
  divan: "Divan", katil: "Divan", "katil divan": "Divan", bed: "Divan",
  tilam: "Mattress", mattress: "Mattress",
  kerusi: "Chair", chair: "Chair",
  almari: "Wardrobe", "almari pakaian": "Wardrobe", wardrobe: "Wardrobe",
  "rak buku": "Bookshelf", bookshelf: "Bookshelf",
  meja: "Table", table: "Table",
};
const catalog: Record<string, number[][]> = reference;

/** Match the original item only; edited translations and room occupancy do not establish ownership. */
export function getCheckoutFurnitureOwnership(blockCode: string, roomNo: string, originalItem: string): CheckoutFurnitureOwnership | null {
  const itemKey = originalItem.replace(/\u00a0/g, " ").trim().replace(/^inventori\s*:\s*/i, "").replace(/\s+/g, " ").toLowerCase();
  const item = Object.prototype.hasOwnProperty.call(aliases, itemKey) ? aliases[itemKey] : undefined;
  if (!item) return null;

  const block = blockCode.trim().replace(/^block\s+/i, "").toUpperCase();
  const inputRoom = roomNo.trim().toUpperCase().replace(/\s+/g, "");
  const match = inputRoom.match(/^(?:([AB])-?)?(\d{3})$/);
  const canonicalRoom = match && /^[AB]$/.test(block) && (!match[1] || match[1] === block) ? `${block}${match[2]}` : inputRoom;
  const unknown: CheckoutFurnitureOwnership = { item, roomNo: canonicalRoom, status: "unknown", label: "Ownership not recorded", klgQuantity: null, utmspaceQuantity: null };
  if (!match || !/^[AB]$/.test(block) || (match[1] && match[1] !== block)) return unknown;

  // Tables are furniture, but the supplied ownership reference does not cover them.
  const index = CHECKOUT_FURNITURE_ITEMS.indexOf(item as CatalogItem);
  const quantities = catalog[canonicalRoom];
  if (index < 0 || !quantities) return unknown;
  const klgQuantity = quantities[0]?.[index], utmspaceQuantity = quantities[1]?.[index];
  if (!Number.isInteger(klgQuantity) || klgQuantity < 0 || !Number.isInteger(utmspaceQuantity) || utmspaceQuantity < 0) return unknown;
  const recorded = { ...unknown, klgQuantity, utmspaceQuantity };
  if (klgQuantity > 0 && utmspaceQuantity > 0) return { ...recorded, status: "mixed", label: "KLG & UTM SPACE" };
  if (klgQuantity > 0) return { ...recorded, status: "klg", label: "Under KLG" };
  if (utmspaceQuantity > 0) return { ...recorded, status: "utmspace", label: "Under UTM SPACE" };
  return recorded;
}
