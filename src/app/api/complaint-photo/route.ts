import { getSessionProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { complaintDriveIds,existingComplaintStorage,isComplaintPhotoId } from "@/lib/complaint-photo-source";
import { archivedComplaintBlob,inlineComplaintImage,photoUnavailable,verifyComplaintImage } from "@/lib/complaint-photo-server";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const preferredRegion="sin1";
export async function GET(request:Request){
  try{
    const params=new URL(request.url).searchParams;
    const id=params.get("complaintId"),rawIndex=params.get("index");
    if([...params.keys()].length!==2||!isComplaintPhotoId(id)||!rawIndex||!/^\d{1,2}$/.test(rawIndex))return photoUnavailable();
    const index=Number(rawIndex);
    const profile=await getSessionProfile();
    if(!profile?.is_active||!["admin","management_viewer","maintenance_staff"].includes(profile.role))return photoUnavailable();
    const db=await createClient();
    // First pass existing complaint RLS using the caller's own session.
    const complaint=await db.from("complaints").select("source,photo_url").eq("id",id).maybeSingle();
    if(complaint.error||!complaint.data)return photoUnavailable();
    if(profile.role==="maintenance_staff"){
      const jobs=await db.from("maintenance_jobs").select("id").eq("complaint_id",id).eq("assigned_to",profile.id).limit(1);
      if(jobs.error||!jobs.data?.length)return photoUnavailable();
    }
    const admin=createAdminClient();
    if(complaint.data.source==="google_form"){
      const file=complaintDriveIds(complaint.data.photo_url)[index];
      if(!file)return photoUnavailable();
      const archived=await archivedComplaintBlob(admin,id,file);
      return archived?inlineComplaintImage(archived.blob,archived.mime):photoUnavailable();
    }
    const stored=index===0?existingComplaintStorage(complaint.data.photo_url):null;
    if(!stored)return photoUnavailable();
    const {data,error}=await admin.storage.from(stored.bucket).download(stored.path);
    return error||!data||!await verifyComplaintImage(data,stored.mime)?photoUnavailable():inlineComplaintImage(data,stored.mime);
  }catch{return photoUnavailable();}
}
