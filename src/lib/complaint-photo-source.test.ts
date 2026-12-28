// @vitest-environment node
import { expect,it } from "vitest";
import { complaintDriveIds,complaintPhotoUrls,existingComplaintStorage,complaintArchivePath } from "./complaint-photo-source";
import { verifyComplaintImage } from "./complaint-photo-server";
import sharp from "sharp";
import { createHash } from "node:crypto";
const id="11111111-1111-4111-8111-111111111111",file="abcdefghijklmnopqrstuvwxyz_12345",second="12345678901234567890123456789012";
it("matches only canonical Google Drive complaint links and preserves multiple originals",()=>{
  const url=`https://drive.google.com/open?id=${file}, https://drive.google.com/file/d/${second}/view, https://drive.google.com/open?id=${file}`;
  expect(complaintDriveIds(url)).toEqual([file,second]);
  expect(complaintPhotoUrls(id,"google_form",url)).toEqual([`/api/complaint-photo?complaintId=${id}&index=0`,`/api/complaint-photo?complaintId=${id}&index=1`]);
  for(const invalid of [`https://drive.google.com.evil/open?id=${file}`,`https://drive.google.com/open?id=${file}&x=true`,`https://drive.google.com@evil/open?id=${file}`])expect(complaintDriveIds(invalid)).toEqual([]);
  expect(complaintPhotoUrls(id,"manual",url)).toEqual([]);
  expect(existingComplaintStorage("storage://checkout-evidence/complaints/source image.webp")).toEqual({bucket:"checkout-evidence",path:"complaints/source image.webp",mime:"image/webp"});
  expect(existingComplaintStorage("storage://checkout-evidence/complaints/../private.jpg")).toBeNull();
});
it("checks real image bytes, exact hash, image type and size",async()=>{
  const bytes=await sharp({create:{width:20,height:10,channels:3,background:"blue"}}).jpeg().toBuffer();
  const blob=new Blob([new Uint8Array(bytes)],{type:"image/jpeg"}),sha=createHash("sha256").update(bytes).digest("hex");
  expect(await verifyComplaintImage(blob,"image/jpeg",sha,bytes.length)).toBe(true);
  expect(await verifyComplaintImage(blob,"image/png")).toBe(false);
  expect(await verifyComplaintImage(blob,"image/jpeg","a".repeat(64))).toBe(false);
  expect(await verifyComplaintImage(blob,"image/jpeg",sha,bytes.length+1)).toBe(false);
  expect(await verifyComplaintImage(new Blob(["<html>Google login</html>"],{type:"image/jpeg"}),"image/jpeg")).toBe(false);
  expect(complaintArchivePath(id,file,sha,"image/jpeg")).toBe(`${id}/${file}/${sha}.jpg`);
});
