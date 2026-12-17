// The only approved occupied-room exception visible to UTMSPACE. Keep this
// bounded allowlist synchronized with the database constraint; never expose
// arbitrary Admin notes or other user-supplied text through the public portal.
export const A706_OCCUPANCY_EXCEPTION_REFERENCE = "KLGCR-COR-A6DA7C28";
export const A706_OCCUPANCY_EXCEPTION_REMARK = "The second inspection report was received on 16 December 2026. On 17 December 2026, UTMSPACE had already placed a tenant in Room A706 when the cleaner attended. The cleaner could not enter the occupied room to address the reported musty smell. No further room entry or odour treatment was carried out. Room status was administratively set to Ready for Occupancy because it was already occupied; cleaning was not performed.";
export const CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS = "Not performed — already occupied";
export const CHECKOUT_OCCUPANCY_EXCEPTION_EVENT = "Ready — already occupied; cleaning not performed";
export function checkedCheckoutOccupancyException(value:unknown):string|null {
  return value===A706_OCCUPANCY_EXCEPTION_REMARK ? A706_OCCUPANCY_EXCEPTION_REMARK : null;
}
