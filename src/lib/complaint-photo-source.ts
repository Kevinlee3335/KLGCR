export const complaintPhotoBucket = "complaint-original-photos";
export const complaintPhotoMaxBytes = 25 * 1024 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const driveId = /^[A-Za-z0-9_-]{20,80}$/;
export const isComplaintPhotoId = (v: unknown): v is string => typeof v === "string" && uuid.test(v);
export const isComplaintDriveId = (v: unknown): v is string => typeof v === "string" && driveId.test(v);
export function complaintDriveIds(url: string | null | undefined): string[] {
  return [...new Set((url || "").split(/[,\r\n]+/).flatMap(part => {
    const match = part.trim().match(/^https:\/\/drive\.google\.com\/(?:open\?id=([A-Za-z0-9_-]{20,80})|file\/d\/([A-Za-z0-9_-]{20,80})\/view)$/);
    return match ? [match[1] || match[2]] : [];
  }))];
}
export const complaintPhotoExtensions = {"image/jpeg":"jpg","image/png":"png","image/webp":"webp"} as const;
export type ComplaintPhotoMime = keyof typeof complaintPhotoExtensions;
export function isComplaintPhotoMime(value: unknown): value is ComplaintPhotoMime {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(complaintPhotoExtensions,value);
}
export function complaintArchivePath(id:string,file:string,sha:string,mime:ComplaintPhotoMime) {
  return `${id}/${file}/${sha}.${complaintPhotoExtensions[mime]}`;
}
export function existingComplaintStorage(url:string|null|undefined) {
  if(!url) return null;
  const match=url.match(/^storage:\/\/(checkout-evidence|maintenance-evidence)\/(complaints\/[^?#\\]+\.(?:jpg|jpeg|png|webp))$/i);
  if(!match || match[2].split("/").some(part=>!part||part===".."||part==="."||part.includes("%")))return null;
  const extension=match[2].split(".").pop()?.toLowerCase();
  const mime:ComplaintPhotoMime=extension==="png"?"image/png":extension==="webp"?"image/webp":"image/jpeg";
  return {bucket:match[1],path:match[2],mime};
}
export function complaintPhotoUrls(id:string,source:string|null|undefined,photo:string|null|undefined) {
  if(!isComplaintPhotoId(id))return [];
  const count=source==="google_form"?complaintDriveIds(photo).length:existingComplaintStorage(photo)?1:0;
  return Array.from({length:count},(_,index)=>`/api/complaint-photo?complaintId=${id}&index=${index}`);
}

/** Preserve the previously available Drive original as an admin-only fallback when inline preview fails. */
export function complaintOriginalAttachmentUrls(source:string|null|undefined,photo:string|null|undefined){
  return source==="google_form"?complaintDriveIds(photo).map(file=>`https://drive.google.com/open?id=${file}`):[];
}
