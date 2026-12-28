import { complaintDriveIds } from "@/lib/complaint-photo-source";
import { archivedComplaintBlob,inlineComplaintImage } from "@/lib/complaint-photo-server";
import { getSessionProfile } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { isSafeUtmspacePhoto,parseUtmspacePhotoQuery,readUtmspacePhotoLocator,readUtmspacePhotoMetadata } from "@/lib/utmspace-photos";

export const dynamic="force-dynamic";
export const runtime="nodejs";
export const preferredRegion="sin1";
const PRIVATE_HEADERS={
  "Cache-Control":"private, no-store, max-age=0",
  "Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'; sandbox",
  "Cross-Origin-Resource-Policy":"same-origin",
  "Referrer-Policy":"no-referrer",
  "X-Content-Type-Options":"nosniff"
};
function unavailable(){return new Response("Photo unavailable.",{status:404,headers:PRIVATE_HEADERS})}

/** The browser can supply only a canonical scoped reference and photo UUID.
 * First prove active identity and membership under the viewer's authenticated
 * RPC. Then resolve the private object through an independent, service-only
 * scope guard. Never sign or fetch caller-supplied bucket/path/URLs. */
export async function GET(request:Request) {
  try {
    const selection=parseUtmspacePhotoQuery(new URL(request.url).searchParams);
    if(!selection)return unavailable();
    const profile=await getSessionProfile();
    if(profile?.role!=="utmspace_viewer"||!profile.is_active||("deleted_at" in profile&&profile.deleted_at))return unavailable();
    const rows=await readUtmspacePhotoMetadata(await createClient(),selection.scope);
    const photo=rows?.find(item=>item.id===selection.photoId);
    if(!photo)return unavailable();
    const admin=createAdminClient();
    const locator=await readUtmspacePhotoLocator(admin,selection.scope,photo,profile.id);
    if(!locator)return unavailable();
    if(locator.kind==="drive"){
      // Retain both exact scoped authorizations above. Resolve only this approved
      // source complaint's enrolled original, never a URL supplied by the viewer.
      const source=await admin.from("complaints").select("id,source,photo_url").eq("complaint_no",photo.reference).maybeSingle();
      const file=complaintDriveIds(locator.url)[0];
      if(source.error||source.data?.source!=="google_form"||!file||!complaintDriveIds(source.data.photo_url).includes(file))return unavailable();
      const original=await archivedComplaintBlob(admin,source.data.id,file);
      return original?inlineComplaintImage(original.blob,original.mime):unavailable();
    }
    const {data,error}=await admin.storage.from(locator.bucket).download(locator.path);
    if(error||!data||!await isSafeUtmspacePhoto(data,locator.mime))return unavailable();
    return new Response(data.stream(),{status:200,headers:{
      ...PRIVATE_HEADERS,"Content-Type":locator.mime,
      "Content-Length":String(data.size),"Content-Disposition":"inline"
    }});
  } catch {return unavailable();}
}
