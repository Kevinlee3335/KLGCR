import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import reference from "./checkout-furniture-reference.json";
import { CHECKOUT_FURNITURE_ITEMS, getCheckoutFurnitureOwnership } from "./checkout-furniture-ownership";

describe("checkout furniture ownership reference", () => {
  it("preserves every room and owner quantity from the approved A/B inspection reference", () => {
    const template = readFileSync(resolve(process.cwd(), "public/checkout-ab-inspection.html"), "utf8");
    const source = template.match(/const ROOMS=(.*?),NAMES=(\[[^\]]+\]),OWNERS=(\[[^\]]+\])/);
    expect(source).not.toBeNull();
    const rooms = JSON.parse(source![1]) as Record<string, { ref: number[][] }>;
    expect(JSON.parse(source![2].replace(/'/g, '"'))).toEqual(CHECKOUT_FURNITURE_ITEMS);
    expect(JSON.parse(source![3].replace(/'/g, '"'))).toEqual(["KLGCR", "UTMSPACE"]);
    expect(Object.keys(reference)).toHaveLength(424);
    expect(reference).toEqual(Object.fromEntries(Object.entries(rooms).map(([room, value]) => [room, value.ref])));
  });

  it.each([
    ["A", "A103", "Almari pakaian", "utmspace", 0, 2],
    ["A", "A104", "Almari pakaian", "klg", 2, 0],
    ["B", "B101", "Kerusi", "utmspace", 0, 2],
    ["B", "B317", "Tilam", "utmspace", 0, 2],
    ["B", "B106", "Katil", "klg", 4, 0],
    ["B", "B211", "Almari", "klg", 4, 0],
    ["B", "B401", "Divan", "klg", 2, 0],
    ["B", "B816", "Chair", "klg", 2, 0],
  ])("uses the room and furniture category for %s %s %s", (block, room, item, status, klgQuantity, utmspaceQuantity) => {
    expect(getCheckoutFurnitureOwnership(block, room, item)).toMatchObject({ roomNo: room, status, klgQuantity, utmspaceQuantity });
  });

  it("keeps mixed bookshelves separate from the other furniture in the same room", () => {
    expect(getCheckoutFurnitureOwnership("A", "A103", "Rak buku")).toEqual({ item: "Bookshelf", roomNo: "A103", status: "mixed", label: "KLG & UTM SPACE", klgQuantity: 1, utmspaceQuantity: 1 });
    expect(getCheckoutFurnitureOwnership("A", "A104", "Bookshelf")).toMatchObject({ status: "mixed", klgQuantity: 1, utmspaceQuantity: 1 });
    expect(getCheckoutFurnitureOwnership("A", "A221", "Rak buku")).toMatchObject({ status: "mixed", klgQuantity: 3, utmspaceQuantity: 1 });
    expect(getCheckoutFurnitureOwnership("A", "A103", "Wardrobe")?.label).toBe("Under UTM SPACE");
    expect(getCheckoutFurnitureOwnership("A", "A104", "Wardrobe")?.label).toBe("Under KLG");
  });

  it("accepts original inventory headings and formatting without using edited English", () => {
    expect(getCheckoutFurnitureOwnership(" block a ", " 103 ", "  INVENTORI :  ALMARI\u00a0PAKAIAN  ")).toMatchObject({ item: "Wardrobe", roomNo: "A103", status: "utmspace" });
    expect(getCheckoutFurnitureOwnership("B", "b 106", "Inventori: Katil divan")).toMatchObject({ item: "Divan", roomNo: "B106", status: "klg" });
    expect(getCheckoutFurnitureOwnership("A", "a-103", "Almari")).toMatchObject({ item: "Wardrobe", roomNo: "A103", status: "utmspace" });
    expect(getCheckoutFurnitureOwnership("A", "A103", "Wardrobe broken")).toBeNull();
  });

  it.each(["Meja", "Inventori: Meja", "Table"])("shows unknown ownership for uncatalogued furniture %s", item => {
    expect(getCheckoutFurnitureOwnership("A", "A103", item)).toMatchObject({ item: "Table", status: "unknown", label: "Ownership not recorded", klgQuantity: null, utmspaceQuantity: null });
  });

  it.each([
    ["A", "A999"], ["B", "B999"], ["B", "A103"], ["C", "C103"], ["", "A103"], ["A", ""], ["A", "A103-104"],
  ])("does not borrow another room's reference for %s %s", (block, room) => {
    expect(getCheckoutFurnitureOwnership(block, room, "Wardrobe")).toMatchObject({ status: "unknown", label: "Ownership not recorded", klgQuantity: null, utmspaceQuantity: null });
  });

  it.each(["Kipas", "Tandas", "Kebersihan Dinding", "Fan", "Water tap", "", "constructor", "__proto__"])("omits furniture ownership for unrelated or unrecognised item %s", item => {
    expect(getCheckoutFurnitureOwnership("A", "A103", item)).toBeNull();
  });
});
