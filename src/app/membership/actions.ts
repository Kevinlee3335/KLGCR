"use server";
import { randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashToken, validToken, membershipToken, registrationSchema, nextPeriod, receiptBytes, membershipEnabled, appOrigin, receiptOptionalForTesting } from "@/lib/membership";
import { MEMBERSHIP_DECLARATION_VERSION, MEMBERSHIP_DECLARATION_CLAUSES } from "@/lib/membership-declaration";
import { deliverMembershipEmails } from "@/lib/membership-email";
import { sealToken } from "@/lib/membership-secrets";
import { membershipPhoneSchema, missingMembershipDetails } from "@/lib/membership-profile";

type State = { error: string; needsPhone?: boolean; needsStudentCard?: boolean };
export type MemberRequestState = State & { success: string };
async function checkRequest(form: FormData) {
  if (!membershipEnabled()) throw new Error("Registration is not available yet.");
  if (form.get("website") || form.get("consent") !== "yes") throw new Error("Please confirm your details and consent.");
  const requestHeaders = await headers();
  // Vercel overwrites its forwarded headers at the platform boundary.
  const ip = (requestHeaders.get("x-vercel-forwarded-for") || (process.env.VERCEL ? requestHeaders.get("x-forwarded-for") : null))?.split(",")[0]?.trim();
  if (process.env.VERCEL && !ip) throw new Error("Unable to verify this request. Please try again.");
  const { data, error } = await createAdminClient().rpc("membership_rate_limit", { p_key: hashToken(ip || "local-development") });
  if (error || data !== true) throw new Error("Too many requests. Please try again in an hour.");
  appOrigin();
}
async function uploadReceipt(form: FormData, memberId: string) {
  const input = form.get("receipt");
  if (receiptOptionalForTesting() && (!input || (input instanceof File && !input.size))) return null;
  const file = await receiptBytes(input);
  const path = `${memberId}/${randomUUID()}.${file.extension}`;
  const { error } = await createAdminClient().storage.from("membership-receipts").upload(path, file.bytes, { contentType: file.type, upsert: false });
  if (error) throw new Error("Receipt could not be uploaded. Please try again.");
  return path;
}
async function uploadPersonalPhoto(form: FormData, memberId: string, accessCard=false) {
 const input=form.get(accessCard?"access_card":"personal_photo");
 if(!(input instanceof File)||!input.size||input.size>1024*1024) throw new Error(accessCard?"Upload a clear Access Card photo with the bottom code visible.":"Add your personal photo using Take photo or Upload photo.");
 const file=await receiptBytes(input);
 if(file.type==="application/pdf") throw new Error("Your personal photo must be a JPG or PNG image.");
 const path=memberId+"/"+randomUUID()+"."+file.extension;
 const {error}=await createAdminClient().storage.from("membership-photos").upload(path,file.bytes,{contentType:file.type,upsert:false});
 if(error) throw new Error("Your personal photo could not be uploaded. Please try again.");
 return path;
}
async function uploadStudentCard(form: FormData, memberId: string) {
 const input=form.get("student_card");
 if(!(input instanceof File)||!input.size||input.size>1024*1024) throw new Error("Upload a clear student card photo up to 1 MB.");
 const file=await receiptBytes(input);
 if(file.type==="application/pdf") throw new Error("Your student card photo must be a JPG or PNG image.");
 const path=`${memberId}/${randomUUID()}.${file.extension}`;
 const {error}=await createAdminClient().storage.from("membership-photos").upload(path,file.bytes,{contentType:file.type,upsert:false});
 if(error) throw new Error("Your student card photo could not be uploaded. Please try again.");
 return path;
}
function suppliedStudentCard(form: FormData) {
 const file=form.get("student_card");
 return file instanceof File && file.size>0;
}
function renewalDetails(form: FormData, member: Parameters<typeof missingMembershipDetails>[0]) {
 const needs=missingMembershipDetails(member);
 const rawPhone=String(form.get("phone_number")||"").trim();
 const phone=rawPhone ? membershipPhoneSchema.safeParse(rawPhone) : null;
 if(phone && !phone.success) throw new Error("Enter a valid phone number with 7 to 15 digits.");
 return {
  phone:phone?.success ? phone.data : null,
  needsPhone:needs.needsPhone && !phone?.success,
  needsStudentCard:needs.needsStudentCard && !suppliedStudentCard(form),
 };
}
export async function registerMember(_: State, form: FormData): Promise<State> {
  let token = "";
  let photoPath: string | undefined;
  let cardPath: string | undefined;
  let studentCardPath: string | undefined;
  let path: string | null | undefined;
  try {
    await checkRequest(form);
    if (form.get("rules_consent") !== "yes") throw new Error("Please read and agree to the four membership declaration clauses.");
    const parsed = registrationSchema.safeParse({ ...Object.fromEntries(form), address: form.get("room_no") });
    if (!parsed.success) return { error: "Please complete all required fields with valid details." };
    const receipt=form.get("receipt");
    if(!(receipt instanceof File)||!receipt.size) throw new Error("Upload your payment receipt before registering.");
    const db = createAdminClient();
    const id = randomUUID();
    token = membershipToken();
    const ciphertext = await sealToken(token);
    photoPath = await uploadPersonalPhoto(form, id);
    if(parsed.data.member_type==="resident") cardPath=await uploadPersonalPhoto(form,id,true);
    if(parsed.data.member_type==="outsider") studentCardPath=await uploadStudentCard(form,id);
    path = await uploadReceipt(form, id);
    const { error } = await db.rpc("register_membership_with_details", { p_member: { ...parsed.data, id, photo_path:photoPath, access_card_path:cardPath||null, student_card_path:studentCardPath||null, declaration_accepted:true, declaration_version:MEMBERSHIP_DECLARATION_VERSION, declaration_clauses:MEMBERSHIP_DECLARATION_CLAUSES, token_hash: hashToken(token), token_ciphertext: ciphertext }, p_receipt: path });
    if (error) {
      if (error.code === "23505") throw new Error("Unable to register these details again. Use your existing membership link or contact Management.");
      throw new Error("Registration could not be saved. Please try again or contact Management.");
    }
    try { await deliverMembershipEmails(id); }
    catch (deliveryError) { console.error("Membership registration email remains queued", deliveryError); }
  } catch (error) {
    if (path) await createAdminClient().storage.from("membership-receipts").remove([path]);
    if (cardPath) await createAdminClient().storage.from("membership-photos").remove([cardPath]);
    if (studentCardPath) await createAdminClient().storage.from("membership-photos").remove([studentCardPath]);
    if (photoPath) await createAdminClient().storage.from("membership-photos").remove([photoPath]);
    return { error: error instanceof Error ? error.message : "Unable to register. Please try again." };
  }
  revalidatePath("/admin/members");
  redirect(`/membership/manage/${token}?submitted=1`);
}
export async function submitMemberRequest(_: State, form: FormData): Promise<State> {
  let path: string | null | undefined;
  let studentCardPath: string | undefined;
  const token = String(form.get("token") || "");
  try {
    await checkRequest(form);
    if (!validToken(token)) throw new Error("Invalid membership link.");
    const db = createAdminClient();
    const { data: member, error } = await db.from("memberships").select("id,member_type,status,expires_on,phone_number,student_card_path").eq("token_hash", hashToken(token)).maybeSingle();
    if (error || !member) throw new Error("Invalid membership link.");
    if (member.status !== "active" && member.status !== "pending") throw new Error("Please contact Management about this membership.");
    const period = nextPeriod(member.expires_on);
    if (form.get("period") !== period) throw new Error("Membership changed. Refresh this page before submitting.");
    const details=renewalDetails(form,member);
    if(details.needsPhone||details.needsStudentCard) return {error:"Please complete the required membership details to continue your renewal.",...missingMembershipDetails(member)};
    if(member.member_type==="outsider"&&!member.student_card_path) studentCardPath=await uploadStudentCard(form,member.id);
    path = await uploadReceipt(form, member.id);
    const { error: saved } = await db.rpc("submit_membership_receipt_with_details", { p_hash: hashToken(token), p_receipt: path, p_period: period, p_phone_number:details.phone, p_student_card_path:studentCardPath||null });
    if (saved) throw new Error(saved.code === "23505" ? "A receipt for this month is already pending verification or approved." : "Unable to save your receipt. Please try again.");
  } catch (error) {
    if (path) await createAdminClient().storage.from("membership-receipts").remove([path]);
    if (studentCardPath) await createAdminClient().storage.from("membership-photos").remove([studentCardPath]);
    return { error: error instanceof Error ? error.message : "Unable to submit your request." };
  }
  revalidatePath("/admin/members");
  redirect(`/membership/manage/${token}?submitted=1`);
}
export async function cancelMembership(form: FormData) {
  if (!membershipEnabled() || form.get("confirm") !== "yes") return;
  const token = String(form.get("token") || "");
  if (!validToken(token)) return;
  const { error } = await createAdminClient().rpc("cancel_membership", { p_hash: hashToken(token) });
  if (error) throw new Error("Cancellation could not be saved. Please contact Management.");
  revalidatePath("/admin/members");
  redirect(`/membership/manage/${token}`);
}

export async function submitPublicMemberRequest(_: MemberRequestState, form: FormData): Promise<MemberRequestState> {
  let path: string | null | undefined;
  let studentCardPath: string | undefined;
  try {
    await checkRequest(form);
    const name=String(form.get("full_name")||"").trim();
    const idType=String(form.get("id_type")||"");
    const identification=String(form.get("identification")||"").trim();
    const identificationLookup=identification.toUpperCase().replace(/[^A-Z0-9]/g,"");
    const email=String(form.get("email")||"").trim().toLowerCase();
    const intent=String(form.get("intent")||"");
    if (!name || name.length>200 || !["IC","Passport"].includes(idType) || !identificationLookup || identification.length>200 || email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !["renew","cancel"].includes(intent)) throw new Error("Enter your full name, IC / Passport number and a valid email address.");
    const db=createAdminClient();
    const escape=(value:string)=>value.replace(/[\\%_]/g,"\\$&");
    const {data: matches,error: matchError}=await db.from("memberships").select("id,room_no,member_type,phone_number,student_card_path").eq("id_type",idType).eq("identification_lookup",identificationLookup).ilike("full_name",escape(name)).ilike("email",escape(email)).limit(2);
    if (matchError) throw new Error("Unable to submit your request. Please try again.");
    const member=matches?.length===1?matches[0]:null;
    let phone: string | null=null;
    if (intent === "renew") {
      const details=renewalDetails(form,member);
      if(details.needsPhone||details.needsStudentCard) return {error:"Please complete the required membership details to continue your renewal.",success:"",...missingMembershipDetails(member)};
      phone=details.phone;
      const uploadId=member?.id||randomUUID();
      if(!member?.student_card_path&&(!member||member.member_type==="outsider")) studentCardPath=await uploadStudentCard(form,uploadId);
      path=await uploadReceipt(form,uploadId);
    }
    const {error}=await db.from("membership_requests").insert({full_name:name,room_no:member?.room_no||"Not matched",id_type:idType,identification,email,request_type:intent,member_id:member?.id||null,receipt_path:path||null,phone_number:phone,student_card_path:studentCardPath||null});
    if (error && error.code!=="23505") throw new Error("Unable to save your request. Please try again.");
    if (error && path) await db.storage.from("membership-receipts").remove([path]);
    if (error && studentCardPath) await db.storage.from("membership-photos").remove([studentCardPath]);
    revalidatePath("/admin/members");
    return {error:"",success:"Your request has been submitted for Management verification. Your membership will change only after approval."};
  } catch(error) {
    if(path) await createAdminClient().storage.from("membership-receipts").remove([path]);
    if(studentCardPath) await createAdminClient().storage.from("membership-photos").remove([studentCardPath]);
    return {error:error instanceof Error?error.message:"Unable to submit your request.",success:""};
  }
}
