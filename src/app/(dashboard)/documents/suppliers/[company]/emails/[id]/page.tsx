import Link from 'next/link';
import { Suspense } from 'react';
import '../../../supplier-mail.css';
import { notFound } from 'next/navigation';
import { AppShell } from '@/components/app-shell';
import { SupplierDocumentButton } from '@/components/supplier-document-button';
import { folders } from '@/lib/supplier-mail/rules';
import { SupplierComplianceLinks, supplierComplianceLinks } from '@/components/supplier-compliance-links';
import { SupplierEmailRead } from '@/components/supplier-email-read';
import { AcknowledgeIncomingEmail } from '@/components/acknowledge-incoming-email';
import { requireRole } from '@/lib/auth';
import { getSupplierCompany } from '@/lib/supplier-mail/queries';
import { createClient } from '@/lib/supabase/server';
import { mailbox } from '@/lib/supplier-mail/rules';
import paymentStyles from '@/components/payment-mail.module.css';
export default async function SupplierEmail({params}:{params:Promise<{company:string;id:string}>}) {
  const profile=await requireRole(['admin','management_viewer']);
  const {company,id}=await params;
  if(!/^[0-9a-f]{10,40}$/.test(id))notFound();
  const db=await createClient();
  const [supplier,result]=await Promise.all([
    getSupplierCompany(company,db),
    db.from('supplier_emails').select('subject,sender,received_at,body_text').eq('company',company).eq('id',id).maybeSingle(),
  ]);
  if(!supplier)notFound();
  if(result.error)return <AppShell profile={profile} title="Supplier email"><p role="alert">Unable to load email.</p></AppShell>;
  const email=result.data;if(!email)notFound();
  return <AppShell profile={profile} title={supplier.name}>
    <SupplierEmailRead id={id}/>
    <div className="supplier-archive supplier-email-detail">
      <p><Link className="supplier-back" href={`/documents/suppliers/${company}`}>← Company emails</Link></p>
      <section className="supplier-records supplier-message">
        <h2>{email.subject || '(No subject)'}</h2>
        <p>From: {email.sender}<br/>{new Date(email.received_at).toLocaleString('en-MY',{timeZone:'Asia/Kuala_Lumpur'})}</p>
        <a className="supplier-small-action" href={`https://mail.google.com/mail/u/?authuser=${encodeURIComponent(mailbox)}#all/${id}`} target="_blank" rel="noreferrer">Open original in Gmail</a>
        <div style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',marginTop:24}}>{email.body_text || 'Open the original email to view formatted content.'}</div>
        {profile.role==='admin' && <AcknowledgeIncomingEmail sourceKind="supplier" sourceId={id}/>}
      </section>
      <section className="supplier-records supplier-message">
        <h2>PDF attachments</h2>
        <Suspense fallback={<p role="status">Loading attachments…</p>}>
          <Attachments db={db} id={id} isAdmin={profile.role==='admin'} userId={profile.id}/>
        </Suspense>
      </section>
    </div>
  </AppShell>;
}

async function Attachments({ db, id, isAdmin, userId }: { db: Awaited<ReturnType<typeof createClient>>; id: string; isAdmin: boolean; userId: string }) {
  const attachments=await db.from('supplier_mail_attachments').select('file_name,document_id,issue,supplier_mail_documents(folder)').eq('message_id',id);
  const links=supplierComplianceLinks(db,[...new Set((attachments.data??[]).flatMap(file=>file.document_id?[file.document_id]:[]))]);
  return attachments.error?<p role="alert">Unable to load attachments.</p>:<>
          {!attachments.data?.length&&<p>No archived PDF attachments yet. Synchronization may still be processing this email.</p>}
          {attachments.data?.map((file,i)=>{
            const document=Array.isArray(file.supplier_mail_documents)?file.supplier_mail_documents[0]:file.supplier_mail_documents;
            const reviewFolder= file.document_id && !file.issue ? folders.find(f=>f===document?.folder) : undefined;
            const isQuotation=reviewFolder==='Quotation';
            const actions=file.document_id?<div className="supplier-file-actions">
              <SupplierDocumentButton id={file.document_id}/>
              <SupplierComplianceLinks id={file.document_id} sourceMessageId={id} isAdmin={isAdmin} userId={userId} isQuotation={isQuotation} reviewFolder={reviewFolder} links={links}/>
            </div>:<span>{file.issue || 'Awaiting download'}</span>;
            if(isQuotation || reviewFolder==='Invoice'){
              const previewUrl=`/api/supplier-mail/documents/${file.document_id}?${new URLSearchParams({messageId:id})}`;
              return <article className="supplier-quotation-attachment" key={`${file.document_id}-${i}`}>
                <h3>{file.file_name}</h3>
                <div className="supplier-quotation-preview-grid">
                  <div className={paymentStyles.preview}>
                    <iframe src={previewUrl} title={`${reviewFolder} preview: ${file.file_name}`} loading={i===0?'eager':'lazy'} referrerPolicy="no-referrer"/>
                    <div className={paymentStyles.previewLink}><span>{`${reviewFolder} PDF`}</span><a className={paymentStyles.link} href={`${previewUrl}&original=1`} target="_blank" rel="noopener noreferrer">Open original</a></div>
                  </div>
                  <aside aria-label={`Review ${reviewFolder.toLowerCase()}: ${file.file_name}`}>{actions}</aside>
                </div>
              </article>;
            }
            return <article className="supplier-file-row" key={i}><strong>{file.file_name}</strong>{actions}</article>;
          })}
        </>;
}
