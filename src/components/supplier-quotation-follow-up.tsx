import { DashboardActionFollowUp } from './dashboard-action-follow-up';
import { documentReviewerStage } from '@/lib/document-review-status';
import { createClient } from '@/lib/supabase/server';

export async function SupplierQuotationFollowUp({userId}:{userId:string}) {
 if(documentReviewerStage(userId)!=='james')return null;
 const db=await createClient();
 const {data,count,error}=await db.from('compliance_cycle_documents')
  .select('id,supplier_document_id,source_message_id,file_name,supplier_mail_documents(company)',{count:'exact'})
  .is('cycle_id',null).in('kind',['quotation','supplier_document']).eq('source','supplier_email').eq('review_stage','james')
  .order('created_at').limit(12);
 if(error||!count)return null;
 return <DashboardActionFollowUp title="Supplier Document Approval" subtitle="Verified by Kevin or Fikri. Review and approve before the document is emailed to its supplier." count={count}
 items={(data??[]).map(row=>{const company=(Array.isArray(row.supplier_mail_documents)?row.supplier_mail_documents[0]:row.supplier_mail_documents)?.company;return {
 id:row.id,name:company??'Supplier',detail:row.file_name,meta:'Awaiting James Approve',
 href:`/documents/suppliers/${company}/emails/${row.source_message_id}#quotation-${row.supplier_document_id}`,
 };})} href="/documents/suppliers" action="Review & approve" nameColumn="Supplier" detailColumn="Document" metaColumn="Status"/>;
}
