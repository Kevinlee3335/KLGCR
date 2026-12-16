import type { SupabaseClient } from "@supabase/supabase-js";
import { utmspaceDefectSelection, isUtmspaceDefectReference, type UtmspaceDefectContext, type UtmspaceDefectKind } from "@/lib/utmspace-defect";
import { isUtmspaceCheckoutReference } from "@/lib/utmspace-access";
import { createClient } from "@/lib/supabase/server";

export type UtmspacePhoto = {
  id: string;
  kind: "original" | "completion" | "cleaning" | "painting";
  reference: string | null;
  jobReference: string | null;
  completionAt: string | null;
  createdAt: string | null;
  caption: string | null;
  url: string;
  display: "link" | "image";
};
export type DefectPhotoScope = { scope: "defect"; kind: UtmspaceDefectKind; reference: string; context: UtmspaceDefectContext };
export type CheckoutPhotoScope = { scope: "checkout"; reference: string };
export type UtmspacePhotoScope = DefectPhotoScope | CheckoutPhotoScope;
type DefectSelection = Omit<DefectPhotoScope,"scope">;
type PhotoClient = Pick<SupabaseClient,"rpc">;

const record = (value: unknown): value is Record<string,unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const uuidPattern = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const imageFilename = `${uuidPattern}\\.(?:jpg|jpeg|png|webp)`;
const uuidRE = new RegExp(`^${uuidPattern}$`,"i");
const exactUuid = (value: unknown):value is string => typeof value === "string" && uuidRE.test(value);
const exactPhotoId = (value:unknown):value is string => exactUuid(value) ||
  typeof value==="string"&&value.startsWith("original-")&&isUtmspaceDefectReference("complaint",value.slice(9));
const isTimestampOrNull = (value: unknown):value is string|null => value === null ||
  (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && Number.isFinite(Date.parse(value)));

export function defectPhotoScope(selection:DefectSelection):DefectPhotoScope|null {
  const {kind,reference,context}=selection;
  return utmspaceDefectSelection({kind,reference,context}) ? {scope:"defect",kind,reference,context} : null;
}
export function checkoutPhotoScope(reference:string):CheckoutPhotoScope|null {
  return isUtmspaceCheckoutReference(reference) ? {scope:"checkout",reference} : null;
}
export function parseUtmspacePhotoQuery(params:URLSearchParams):{scope:UtmspacePhotoScope;photoId:string}|null {
  const keys=[...params.keys()], type=params.get("scope"), reference=params.get("reference"), id=params.get("id");
  if(new Set(keys).size!==keys.length || !reference || !exactPhotoId(id)) return null;
  if(type==="checkout" && exactUuid(id) && keys.length===3 && keys.every(key=>["scope","reference","id"].includes(key))) {
    const scope=checkoutPhotoScope(reference);
    return scope ? {scope,photoId:id} : null;
  }
  if(type==="defect" && keys.length===5 && keys.every(key=>["scope","kind","reference","context","id"].includes(key))) {
    const selection=utmspaceDefectSelection({kind:params.get("kind")??undefined,reference,context:params.get("context")??undefined});
    return selection ? {scope:{scope:"defect",kind:selection.kind,reference,context:selection.context},photoId:id} : null;
  }
  return null;
}
function photoHref(scope:UtmspacePhotoScope,id:string) {
  return "/api/utmspace/photo?"+new URLSearchParams({...scope,id}).toString();
}

/** Retrieve only authorized metadata, never a bucket path, UID or raw Drive URL.
 * Fail closed on malformed rows or unsuccessful RPCs; [] is a known empty list. */
export async function readUtmspacePhotoMetadata(db:PhotoClient,scope:UtmspacePhotoScope):Promise<UtmspacePhoto[]|null> {
  try {
    const query=scope.scope==="defect"
      ? await db.rpc("utmspace_defect_photos",{p_kind:scope.kind,p_reference:scope.reference,p_context:scope.context})
      : await db.rpc("utmspace_checkout_photos",{p_reference:scope.reference});
    if(query.error || !Array.isArray(query.data)) return null;
    const result:UtmspacePhoto[]=[];
    const ids=new Set<string>();
    for(const value of query.data) {
      if(!record(value)) return null;
      const {id,kind,created_at}=value;
      if(!exactPhotoId(id)||ids.has(id)||!isTimestampOrNull(created_at)) return null;
      const reference=scope.scope==="checkout" ? scope.reference : value.reference;
      if(scope.scope==="checkout") {
        if(!exactUuid(id)||kind!=="original"&&kind!=="completion"&&kind!=="cleaning"&&kind!=="painting") return null;
      } else {
        if(kind!=="original"&&kind!=="completion") return null;
        if(!isUtmspaceDefectReference(kind==="original"?"complaint":"job",reference)) return null;
        if(kind==="original" ? id!==`original-${reference}` : !exactUuid(id)) return null;
        if(scope.kind==="complaint"&&kind==="original"&&reference!==scope.reference ||
          scope.kind==="job"&&kind==="completion"&&reference!==scope.reference) return null;
      }
      const caption=value.caption??null;
      if(caption!==null&&(typeof caption!=="string"||caption.length>500)) return null;
      // Only explicit, vetted display metadata is serialized.
      result.push({
        id,kind,reference:typeof reference==="string"?reference:null,
        jobReference:scope.scope==="defect"&&kind==="completion"?reference as string:null,
        completionAt:null,
        createdAt:created_at,
        caption,
        url:photoHref(scope,id),
        display:scope.scope==="defect"&&kind==="original"?"link":"image"
      });
      ids.add(id);
    }
    return result;
  } catch { return null; }
}
export async function loadUtmspaceDefectPhotos(selection:DefectSelection):Promise<UtmspacePhoto[]|null> {
  const scope=defectPhotoScope(selection);
  return scope ? readUtmspacePhotoMetadata(await createClient(),scope) : null;
}
export async function loadUtmspaceCheckoutPhotos(reference:string):Promise<UtmspacePhoto[]|null> {
  const scope=checkoutPhotoScope(reference);
  return scope ? readUtmspacePhotoMetadata(await createClient(),scope) : null;
}

export type PhotoLocator = {kind:"drive";url:string} | {kind:"storage";bucket:"maintenance-evidence"|"checkout-evidence";path:string;mime:string};
function imageMime(path:string):string|null {
  const ext=path.toLowerCase().match(/\.(jpg|jpeg|png|webp)$/)?.[1];
  return ext==="jpg"||ext==="jpeg" ? "image/jpeg" : ext==="png" ? "image/png" : ext==="webp" ? "image/webp" : null;
}
export async function readUtmspacePhotoLocator(db:PhotoClient,scope:UtmspacePhotoScope,photo:UtmspacePhoto,viewerId:string):Promise<PhotoLocator|null> {
  // Trusted viewerId comes only from the verified session profile, not the URL.
  if(!exactUuid(viewerId)||!exactPhotoId(photo.id)) return null;
  const args={p_reference:scope.reference,p_photo_id:photo.id,p_viewer_id:viewerId};
  const query=scope.scope==="defect"
    ? await db.rpc("utmspace_defect_photo_locator",{...args,p_kind:scope.kind,p_context:scope.context})
    : await db.rpc("utmspace_checkout_photo_locator",args);
  if(query.error) return null;
  let row:unknown=query.data;
  if(Array.isArray(row)) { if(row.length!==1) return null; row=row[0]; }
  if(!record(row)) return null;
  const {bucket,storage_path,external_url}=row;
  if(scope.scope==="defect" && (row.id!==photo.id||row.kind!==photo.kind||row.reference!==photo.reference)) return null;
  if(photo.kind==="original"&&scope.scope==="defect") {
    // Existing Admin behavior opens the enrolled Google Form evidence URL. Do
    // not proxy Drive, grant permissions, follow arbitrary links, or fetch
    // from a host selected by a caller. The original Drive ACL still applies.
    if(bucket!=null||storage_path!=null||typeof external_url!=="string"||
      !/^https:\/\/drive\.google\.com\/open\?id=[A-Za-z0-9_-]{20,80}$/.test(external_url)) return null;
    return {kind:"drive",url:external_url};
  }
  if(external_url!=null || typeof storage_path!=="string") return null;
  const expected=scope.scope==="defect"?"maintenance-evidence":"checkout-evidence";
  if(bucket!==expected) return null;
  const modern=`${uuidPattern}/completion/${imageFilename}`;
  const legacy=`${uuidPattern}/[0-9]{13}-${imageFilename}`;
  const expectedPath=scope.scope==="defect"
    ? new RegExp(`^(?:${modern}|${legacy})$`,"i")
    : photo.kind==="original"
      ? new RegExp(`^pdf-import/${uuidPattern}/${uuidPattern}/${imageFilename}$`,"i")
      : new RegExp(`^${uuidPattern}/${photo.kind==="cleaning"?"cleaning":"completion"}/${imageFilename}$`,"i");
  const mime=imageMime(storage_path);
  if(!mime||!expectedPath.test(storage_path)) return null;
  return {kind:"storage",bucket:expected,path:storage_path,mime};
}

/** Only actual supported raster image bytes may be served on our origin. */
export async function isSafeUtmspacePhoto(blob:Blob,mime:string):Promise<boolean> {
  if(blob.size<12||blob.size>10*1024*1024||blob.type!==mime) return false;
  const b=new Uint8Array(await blob.slice(0,12).arrayBuffer());
  switch(mime) {
    case "image/jpeg":return b[0]===0xff&&b[1]===0xd8&&b[2]===0xff;
    case "image/png":return [0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a].every((v,i)=>b[i]===v);
    case "image/webp":return String.fromCharCode(...b.slice(0,4))==="RIFF"&&String.fromCharCode(...b.slice(8,12))==="WEBP";
    default:return false;
  }
}
