import { DirectPageLink } from "@/components/direct-page-link";
import { Suspense } from 'react';
import '../supplier-mail.css';
import { notFound } from 'next/navigation';
import { AppShell } from '@/components/app-shell';
import { SupplierDocumentFolder } from '@/components/supplier-document-folder';
import { SupplierDocumentButton } from '@/components/supplier-document-button';
import { SupplierComplianceLinks, supplierComplianceLinks } from '@/components/supplier-compliance-links';
import { SupplierInboxList, SupplierInboxEmpty } from '@/components/supplier-mail-inbox';
import { SupplierPriceHistory } from '@/components/supplier-price-history';
import { requireRole } from '@/lib/auth';
import { getSupplierCompany } from '@/lib/supplier-mail/queries';
import { createClient } from '@/lib/supabase/server';
import { folders, type Folder } from '@/lib/supplier-mail/rules';
export default async function CompanyArchive({params,searchParams}:{params:Promise<{company:string}>;searchParams:Promise<{folder?:string;q?:string;page?:string;unread?:string}>}) {
  const profile=await requireRole(['admin','management_viewer']);
  const {company}=await params;
  const db=await createClient();
  const supplier=await getSupplierCompany(company,db);
  if(!supplier) notFound();
  const search=await searchParams;
  const folder=folders.find(f=>f===search.folder);
  const q=(search.q || '').slice(0,200).replace(/[%_,()]/g,' ');
  const page=Math.max(1,Math.min(10000,Number.parseInt(search.page || '1') || 1));
  return <AppShell profile={profile} title={supplier.name}><div className="supplier-archive"><p><DirectPageLink className="supplier-back" href="/documents/suppliers">← Company folders</DirectPageLink></p><nav className="supplier-tabs" aria-label="Company document folders"><DirectPageLink className={!folder?"is-active":""} href={`/documents/suppliers/${company}`}>Emails</DirectPageLink>{folders.map(f=><DirectPageLink className={folder===f?"is-active":""} key={f} href={`?folder=${encodeURIComponent(f)}`}>{f}</DirectPageLink>)}</nav>
    {!folder?<div className="supplier-mail-inbox"><Suspense fallback={<p role="status">Loading emails…</p>}><SupplierInboxList db={db} company={company} userId={profile.id} rawSearch={search}/></Suspense><div className="supplier-inbox-welcome">{q&&<Suspense key={q} fallback={null}><SupplierPriceHistory company={company} query={q}/></Suspense>}<SupplierInboxEmpty/></div></div>:<section className="supplier-records"><header className="supplier-records-toolbar"><h2>{folder || 'Emails'}</h2><form className="supplier-search"><input type="hidden" name="folder" value={folder || ''}/><label><span className="supplier-sr-only">Search {folder?'filename':'email subject'}</span><input placeholder={folder?'Search item, description or number…':'Search emails…'} name="q" defaultValue={q} type="search" maxLength={200}/></label><button className="supplier-small-action" type="submit">Search</button></form></header>
    {q&&<Suspense key={q} fallback={null}><SupplierPriceHistory company={company} query={q}/></Suspense>}
    <Suspense key={JSON.stringify([company, folder, q, page])} fallback={<p role="status">Loading archive…</p>}>
      <ArchiveResults db={db} company={company} folder={folder} q={q} page={page} isAdmin={profile.role==='admin'} userId={profile.id}/>
    </Suspense>
    </section>}</div></AppShell>;
}

async function ArchiveResults({ db, company, folder, q, page, isAdmin, userId }: {
  db: Awaited<ReturnType<typeof createClient>>; company: string; folder?: Folder; q: string; page: number; isAdmin: boolean; userId: string;
}) {
  const offset=(page-1)*50;
  let query=folder?db.from('supplier_mail_documents').select('id,file_name,folder,size_bytes,created_at,supplier_mail_attachments(message_id,supplier_emails(subject,received_at))',{count:'exact'}).eq('company',company).eq('folder',folder):db.from('supplier_emails').select('id,subject,sender,received_at',{count:'exact'}).eq('company',company);
  let searchError=false;
  if(q && folder) {
    const matches=await db.rpc('search_supplier_documents',{p_company:company,p_folder:folder,p_query:q});
    searchError=Boolean(matches.error);
    query=query.in('id',(matches.data || []).map((row:{id:string})=>row.id));
  } else if(q) {
    for(const term of q.split(/\s+/).filter(Boolean)) query=query.ilike('subject',`%${term}%`);
  }
  const result=await query.order(folder?'created_at':'received_at',{ascending:false}).order('id').range(offset,offset+49);
  const links=supplierComplianceLinks(db,(result.data??[]).flatMap(row=>'file_name' in row?[row.id]:[]));
  function url(next:number){return `?${new URLSearchParams({...folder?{folder}:{},...q?{q}:{},page:String(next)})}`;}
  return result.error||searchError?<p role="alert">Unable to load archive. Please retry.</p>:<>
      {!result.data?.length&&<p>No {folder?'documents':'emails'} found. Historical import may still be running.</p>}
      {(result.data || []).map(row=>('file_name' in row)?<article className="supplier-file-row" key={row.id}>
        <div className="supplier-file-copy"><span className="supplier-file-type">PDF</span><div>
          <strong>{row.file_name}</strong><small>{(row.size_bytes/1024/1024).toFixed(2)} MB</small>
          {row.supplier_mail_attachments.map((link,i)=>{
            const email=Array.isArray(link.supplier_emails)?link.supplier_emails[0]:link.supplier_emails;
            return <p key={i}><DirectPageLink href={`/documents/suppliers/${company}/emails/${link.message_id}`}>
              {email?.subject || 'Source email'}{email?.received_at?` · ${new Date(email.received_at).toLocaleDateString("en-MY",{timeZone:"Asia/Kuala_Lumpur"})}`:""}
            </DirectPageLink></p>;
          })}
        </div></div>
        <div className="supplier-file-actions">
          <SupplierDocumentFolder id={row.id} folder={row.folder}/>
          <SupplierDocumentButton id={row.id}/>
          <SupplierComplianceLinks id={row.id} sourceMessageId={row.supplier_mail_attachments.length===1?row.supplier_mail_attachments[0].message_id:undefined} isAdmin={isAdmin} userId={userId} isQuotation={row.folder==='Quotation'} reviewFolder={folder} links={links}/>
        </div>
      </article>:<p className="supplier-email-row" key={row.id}><DirectPageLink href={`/documents/suppliers/${company}/emails/${row.id}`}>{row.subject || '(No subject)'}</DirectPageLink><br/><small>{new Date(row.received_at).toLocaleString('en-MY',{timeZone:'Asia/Kuala_Lumpur'})}</small></p>)}
      <footer className="supplier-pagination"><span>{result.count || 0} total · Page {page}</span><div>{page>1&&<DirectPageLink href={url(page-1)}>← Previous</DirectPageLink>}{(result.count || 0)>offset+50&&<DirectPageLink href={url(page+1)}>Next →</DirectPageLink>}</div></footer>
    </>;
}
