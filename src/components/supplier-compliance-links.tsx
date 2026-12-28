import Link from "next/link";
import { documentReviewerStage } from "@/lib/document-review-status";
import { SupplierQuotationAction } from "./supplier-quotation-action";
import { supplierReviewLabel, type Folder } from '@/lib/supplier-mail/rules';
import { Suspense } from "react";
import { dateLabel, linkArchivePath, recordPath } from "@/app/(dashboard)/admin/cert-servicing/record-model";
import type { createClient } from "@/lib/supabase/server";

type ComplianceLinkRow = {
  id: string;
  supplier_document_id: string;
  source_message_id: string;
  review_stage: string;
  source_email: {sender:string} | null;
  fikri_verified_at: string | null;
  kevin_verified_at: string | null;
  james_approved_at: string | null;
  kind: string;
  supplier_review_folder?: string | null;
  source: string;
  compliance_document_delivery: {status:string;recipient:string|null;error:string|null} | null;
  cycle: null | { id: string; due_date: string | null; record: { id: string; title: string } };
};

export async function supplierComplianceLinks(db: Awaited<ReturnType<typeof createClient>>, ids: string[]) {
  const grouped = new Map<string, ComplianceLinkRow[]>();
  if (!ids.length) return { grouped, candidates: new Map<string,string>() };
  const [reviews, eligibility] = await Promise.all([db.from("compliance_cycle_documents")
    .select("id,supplier_document_id,source_message_id,source_email:supplier_emails(sender),kind,source,supplier_review_folder,review_stage,fikri_verified_at,kevin_verified_at,james_approved_at,compliance_document_delivery(status,recipient,error),cycle:compliance_cycles(id,due_date,record:compliance_records!inner(id,title))")
    .in("supplier_document_id", ids).order("created_at").order("id"),
    db.rpc("supplier_mail_review_candidates", {p_document_ids:ids})]);
  const {data,error}=reviews;
  if (error) throw Error("Unable to load quotation review status. Please refresh.");
  for (const row of (data ?? []) as unknown as ComplianceLinkRow[]) {
    const links = grouped.get(row.supplier_document_id) ?? [];
    links.push(row);
    grouped.set(row.supplier_document_id, links);
  }
  const candidates = eligibility.error ? null : new Map<string,string>((eligibility.data??[]).map((r:{document_id:string;source_message_id:string})=>[r.document_id,r.source_message_id]));
  return { grouped,candidates };
}

type LinkLookup = ReturnType<typeof supplierComplianceLinks>;

async function LinkedRecords({ id, links }: { id: string; links: LinkLookup }) {
  const linked = (await links).grouped.get(id);
  return linked?.filter(item=>item.cycle).map(item => <Link prefetch={false}
    key={item.id}
    className="supplier-small-action"
    href={`${recordPath(item.cycle!.record.id)}?focusCycle=${item.cycle!.id}#document-${item.id}`}
  >{item.cycle!.record.title}{item.cycle!.due_date ? ` · ${dateLabel(item.cycle!.due_date)}` : ""}</Link>);
}

export function SupplierComplianceLinks({
  id,
  sourceMessageId,
  isAdmin,
  links, userId, isQuotation = false, reviewFolder,
}: {
  id: string;
  sourceMessageId?: string;
  isAdmin: boolean;
  links: LinkLookup;
  userId?: string;
  isQuotation?: boolean;
  reviewFolder?: Folder;
}) {
  return <>
    {(isQuotation || reviewFolder) && <Suspense fallback={<span>Loading review…</span>}><QuotationReview id={id} sourceMessageId={sourceMessageId} userId={userId} isAdmin={isAdmin} links={links} folder={reviewFolder ?? 'Quotation'}/></Suspense>}
    <Suspense fallback={null}><LinkedRecords id={id} links={links}/></Suspense>
    {isAdmin && <Link prefetch={false} className="supplier-small-action" href={linkArchivePath(id, sourceMessageId)}>Link to Cert &amp; Servicing</Link>}
  </>;
}


async function QuotationReview({id,sourceMessageId,userId,isAdmin,links,folder}:{id:string;sourceMessageId?:string;userId?:string;isAdmin:boolean;links:LinkLookup;folder:Folder}) {
 const {grouped,candidates}=await links;
 const rows=grouped.get(id)??[];
 const rank=(stage:string)=>stage==='approved'?0:stage==='james'?1:2;
 const review=rows.filter(r=>['quotation','supplier_document'].includes(r.kind)&&r.source==='supplier_email').sort((a,b)=>rank(a.review_stage)-rank(b.review_stage))[0];
 if (!review && rows.some(r=>r.kind==='invoice' && r.source==='supplier_email')) return <small>Use the existing linked invoice review below.</small>;
 const label=supplierReviewLabel(review?.kind==='quotation'?'Quotation':review?.supplier_review_folder??folder);
 if (!review && candidates===null) return <small role="status">Review eligibility unavailable — refresh to check.</small>;
 const eligibleSource=candidates?.get(id);
 if (!review && !eligibleSource) return <small className="supplier-archive-status">Archived · No new approval required</small>;
 const source=review?.source_message_id??eligibleSource;
 const matchesSource=!sourceMessageId || sourceMessageId===source;
 const reviewer=userId?documentReviewerStage(userId):undefined;
 const stage=review?.review_stage??'verification';
 const delivery=review?.compliance_document_delivery;
 const stamp=review?.fikri_verified_at?['Fikri',review.fikri_verified_at]:review?.kevin_verified_at?['Kevin',review.kevin_verified_at]:null;
 const date=(s:string)=>new Date(s).toLocaleString('en-MY',{timeZone:'Asia/Kuala_Lumpur'});
 return <div className="supplier-quotation-review" id={`quotation-${id}`}>
 <strong>{stage==='approved'?'Approved by James':stage==='james'?'Awaiting James Approve':'Awaiting Kevin or Fikri Verify'}</strong>
 {label==='invoice'?<small>Send to: Joey (account1@keanlenggroup.com)</small>:review?.source_email?.sender&&<small>Reply to: {review.source_email.sender}</small>}
 {stamp&&<small>Verified by {stamp[0]} · {date(stamp[1])}</small>}
 {review?.james_approved_at&&<small>Approved · {date(review.james_approved_at)}</small>}
 {stage==='verification'&&<small>{label==='quotation'?'Verify only when you agree with the quotation and price. Revised quotations remain separate.':'Verify only after checking this supplier document and its contents. Revisions remain separate.'}</small>}
 {stage==='approved'&&<>
 <small>{delivery?.status==='sent'?`Email sent to ${delivery.recipient}`:delivery?.status==='pending'||delivery?.status==='sending'?label==='invoice'?'Invoice email to Joey queued':'Supplier email queued':delivery?.error??'Supplier email status unavailable — refresh to check.'}</small>
 {delivery?.error&&['pending','sending'].includes(delivery.status)&&<small role="status">{delivery.error}</small>}
 </>}
 {isAdmin&&reviewer&&source&&matchesSource&&((stage==='verification'&&reviewer!=='james')||(stage==='james'&&reviewer==='james'))&&
 <SupplierQuotationAction label={label} documentId={id} sourceMessageId={source} action={reviewer==='james'?'approve':'verify'}/>}
 {source&&!matchesSource&&stage!=='approved'&&<small>Open the original source email to review this {label}.</small>}
 {isAdmin&&reviewer==='james'&&stage==='approved'&&review&&delivery&&['pending','blocked','failed','uncertain'].includes(delivery.status)&&<SupplierQuotationAction label={label} documentId={review.id} sourceMessageId={review.source_message_id} action="retry"/>}
 </div>;
}
