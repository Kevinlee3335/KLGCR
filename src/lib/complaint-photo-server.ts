import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { complaintArchivePath, complaintDriveIds, complaintPhotoBucket, complaintPhotoMaxBytes, isComplaintPhotoMime, type ComplaintPhotoMime } from "./complaint-photo-source";
export const complaintPhotoPrivateHeaders = {
  "Cache-Control":"private, no-store, max-age=0","Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'; sandbox",
  "Cross-Origin-Resource-Policy":"same-origin","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"
};
export function photoUnavailable() { return new Response("Photo unavailable.",{status:404,headers:complaintPhotoPrivateHeaders}); }
export async function hasEnrolledDrivePhoto(admin:SupabaseClient,id:string,file:string) {
  const {data,error}=await admin.from("complaints").select("source,photo_url").eq("id",id).maybeSingle();
  if(error)throw new Error("Complaint lookup failed");
  return data?.source==="google_form"&&complaintDriveIds(data.photo_url).includes(file);
}
export async function verifyComplaintImage(blob:Blob,mime:ComplaintPhotoMime,sha?:string,size?:number) {
  if(blob.size<12||blob.size>complaintPhotoMaxBytes||size!==undefined&&blob.size!==size||blob.type!==mime)return false;
  try {
    const bytes=Buffer.from(await blob.arrayBuffer());
    if(sha&&createHash("sha256").update(bytes).digest("hex")!==sha)return false;
    const info=await sharp(bytes,{limitInputPixels:60_000_000,failOn:"error"}).metadata();
    return info.format===(mime==="image/jpeg"?"jpeg":mime==="image/png"?"png":"webp")&&Boolean(info.width&&info.height);
  }catch{return false;}
}
export async function archivedComplaintBlob(admin:SupabaseClient,id:string,file:string) {
  const row=await admin.from("complaint_photo_imports").select("mime_type,storage_path,sha256,byte_size").eq("complaint_id",id).eq("drive_id",file).eq("status","archived").maybeSingle();
  if(row.error||!row.data)return null;
  const {mime_type:mime,sha256:sha,storage_path:path,byte_size:size}=row.data;
  if(!isComplaintPhotoMime(mime)||!(/^[a-f0-9]{64}$/).test(sha)||path!==complaintArchivePath(id,file,sha,mime))return null;
  const {data,error}=await admin.storage.from(complaintPhotoBucket).download(path);
  if(error||!data||!await verifyComplaintImage(data,mime,sha,size))return null;
  return {blob:data,mime};
}
export function inlineComplaintImage(blob:Blob,mime:ComplaintPhotoMime) {
  return new Response(blob.stream(),{headers:{...complaintPhotoPrivateHeaders,"Content-Type":mime,"Content-Length":String(blob.size),"Content-Disposition":"inline"}});
}
