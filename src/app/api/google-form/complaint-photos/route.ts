import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { complaintArchivePath, complaintPhotoBucket, complaintPhotoMaxBytes,isComplaintDriveId,isComplaintPhotoId,isComplaintPhotoMime } from "@/lib/complaint-photo-source";
import { hasEnrolledDrivePhoto,verifyComplaintImage } from "@/lib/complaint-photo-server";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=60;
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers});
const failureCodes=new Set(["drive_unavailable","unsupported_image","too_large","upload_failed","verification_failed","network_error"]);
function authorized(request:Request){
  const expected=process.env.GOOGLE_FORM_WEBHOOK_SECRET;
  const provided=request.headers.get("x-klgcr-form-secret");
  if(!expected||!provided)return false;
  const a=Buffer.from(expected),b=Buffer.from(provided);
  return a.length===b.length&&timingSafeEqual(a,b);
}
/** Photo-only endpoint. Existing intake, alerts, assignments and source references are untouched. */
export async function POST(request:Request){
  if(!authorized(request)) return reply({error:"Unauthorized"},401);
  try{
    const body=await request.json();
    const admin=createAdminClient();
    if(body?.action==="list"){
      const rows=await admin.rpc("pending_complaint_drive_photos",{p_limit:30});
      if(rows.error) return reply({error:"Photo queue unavailable"},503);
      return reply({items:rows.data||[]});
    }
    const {complaintId,driveId}=body??{};
    if(!isComplaintPhotoId(complaintId)||!isComplaintDriveId(driveId))return reply({error:"Invalid photo reference"},400);
    if(!await hasEnrolledDrivePhoto(admin,complaintId,driveId))return reply({error:"Photo not enrolled"},404);
    if(body.action==="fail"){
      if(!failureCodes.has(body.code))return reply({error:"Invalid failure code"},400);
      const error=await admin.rpc("record_complaint_photo_failure",{p_complaint_id:complaintId,p_drive_id:driveId,p_error:body.code});
      return error.error?reply({error:"Could not record retry"},503):reply({ok:true});
    }
    if(body.action!=="prepare"&&body.action!=="finish")return reply({error:"Invalid action"},400);
    const {mime,sha,size}=body;
    if(!isComplaintPhotoMime(mime)||typeof sha!=="string"||!(/^[a-f0-9]{64}$/).test(sha)||!Number.isSafeInteger(size)||size<12||size>complaintPhotoMaxBytes)return reply({error:"Invalid image metadata"},400);
    const existing=await admin.from("complaint_photo_imports").select("status").eq("complaint_id",complaintId).eq("drive_id",driveId).maybeSingle();
    if(existing.error)return reply({error:"Archive lookup failed"},503);
    if(existing.data?.status==="archived")return reply({ok:true,archived:true});
    const path=complaintArchivePath(complaintId,driveId,sha,mime);
    const storage=admin.storage.from(complaintPhotoBucket);
    if(body.action==="prepare"){
      // Same deterministic, immutable object on retry; never overwrite bytes.
      const present=await storage.info(path);
      if(present.data&&!present.error)return reply({ok:true,alreadyUploaded:true});
      const signed=await storage.createSignedUploadUrl(path,{upsert:false});
      if(signed.error||!signed.data?.signedUrl)return reply({error:"Upload not available"},503);
      return reply({ok:true,uploadUrl:signed.data.signedUrl});
    }
    const uploaded=await storage.download(path);
    if(uploaded.error||!uploaded.data||!await verifyComplaintImage(uploaded.data,mime,sha,size))return reply({error:"Photo verification failed"},422);
    // Exact source still exists; no arbitrary Drive or storage path accepted.
    if(!await hasEnrolledDrivePhoto(admin,complaintId,driveId))return reply({error:"Photo no longer enrolled"},404);
    const saved=await admin.rpc("finish_complaint_photo_archive",{p_complaint_id:complaintId,p_drive_id:driveId,p_mime:mime,p_size:size,p_sha:sha,p_path:path});
    return saved.error||saved.data!==true?reply({error:"Archive record failed"},503):reply({ok:true,archived:true});
  }catch{return reply({error:"Photo sync unavailable"},503);}
}
