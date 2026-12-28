import { DirectPageLink } from '@/components/direct-page-link';
import { Search, Mail, ChevronLeft, ChevronRight, FolderOpen } from 'lucide-react';
import { listSupplierCompanies } from '@/lib/supplier-mail/queries';
import { splitSupplierSender } from '@/lib/supplier-mail/message-body';
import type { createClient } from '@/lib/supabase/server';

export type InboxSearch = {q?:string;page?:string;unread?:string};
type Client = Awaited<ReturnType<typeof createClient>>;
export function inboxSearch(raw:InboxSearch = {}) {
  return {q:(raw.q||'').slice(0,200).replace(/[%_,()]/g,' ').trim(),page:Math.max(1,Math.min(10000,Number.parseInt(raw.page||'1')||1)),unread:raw.unread==='1'};
}
export function inboxUrl(company:string,search:ReturnType<typeof inboxSearch>,id?:string){
  const suffix=new URLSearchParams({...search.q?{q:search.q}:{},...search.unread?{unread:'1'}:{},...search.page!==1?{page:String(search.page)}:{}});
  return '/documents/suppliers/'+company+(id?'/emails/'+id:'')+(suffix.size?'?'+suffix.toString():'');
}
export async function SupplierInboxList({db,company,userId,rawSearch,selectedId}:{db:Client;company:string;userId?:string;rawSearch?:InboxSearch;selectedId?:string}) {
  const search=inboxSearch(rawSearch);
  const offset=(search.page-1)*50;
  let query=db.from('supplier_emails').select('id,subject,sender,received_at,supplier_email_reads(user_id)',{count:'exact'}).eq('company',company);
  if(userId) query=query.eq('supplier_email_reads.user_id',userId);
  if(search.unread) query=query.is('supplier_email_reads',null);
  for(const term of search.q.split(/\s+/).filter(Boolean)) query=query.ilike('subject',`%${term}%`);
  const [result,companies]=await Promise.all([query.order('received_at',{ascending:false}).order('id').range(offset,offset+49),listSupplierCompanies(db)]);
  const href=(page:number)=>inboxUrl(company,{...search,page});
  return <aside className="supplier-inbox-list" aria-label="Email inbox">
    <header className="supplier-inbox-toolbar">
      <div className="supplier-inbox-heading"><h2>Inbox</h2><span>{result.count??0} emails</span></div>
      <details className="supplier-inbox-companies"><summary><FolderOpen size={15}/> {companies.find(c=>c.id===company)?.name??company}</summary>
        <div>{companies.filter(c=>c.id).map(c=><DirectPageLink key={c.id} href={inboxUrl(c.id,{q:'',page:1,unread:false})} aria-current={c.id===company?'page':undefined}>{c.name}</DirectPageLink>)}</div>
      </details>
      <form className="supplier-inbox-search" action={`/documents/suppliers/${company}`}>
        {search.unread&&<input type="hidden" name="unread" value="1"/>}
        <input aria-label="Search email subjects" name="q" defaultValue={search.q} placeholder="Search emails…" type="search" maxLength={200}/>
        <button type="submit" aria-label="Search emails"><Search size={17}/></button>
      </form>
      <nav className="supplier-inbox-filters" aria-label="Filter emails">
        <DirectPageLink href={inboxUrl(company,{...search,page:1,unread:false})} aria-current={!search.unread?'page':undefined}>All mail</DirectPageLink>
        <DirectPageLink href={inboxUrl(company,{...search,page:1,unread:true})} aria-current={search.unread?'page':undefined}>Unread</DirectPageLink>
      </nav>
    </header>
    <div className="supplier-inbox-items">
      {result.error?<p role="alert">Unable to load mail. Please retry.</p>:!result.data?.length?<p>No emails found.</p>:result.data.map(row=>{
        const sender=splitSupplierSender(row.sender);
        const active=row.id===selectedId;
        const isUnread=!active&&!(row.supplier_email_reads??[]).length;
        return <DirectPageLink key={row.id} href={inboxUrl(company,search,row.id)} className={`supplier-inbox-item${active?' is-selected':''}${isUnread?' is-unread':''}`} aria-current={active?'page':undefined}>
          <span className="supplier-inbox-row-top"><strong>{sender.name}</strong><time dateTime={row.received_at}>{new Date(row.received_at).toLocaleDateString('en-MY',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kuala_Lumpur'})}</time></span>
          <span className="supplier-inbox-subject">{row.subject||'(No subject)'}</span>
          {isUnread&&<span className="supplier-unread-dot" aria-label="Unread"/>}
        </DirectPageLink>;
      })}
    </div>
    <footer className="supplier-inbox-pagination"><span>Page {search.page}</span><div>{search.page>1&&<DirectPageLink href={href(search.page-1)} aria-label="Previous page"><ChevronLeft size={18}/></DirectPageLink>}{(result.count??0)>offset+50&&<DirectPageLink href={href(search.page+1)} aria-label="Next page"><ChevronRight size={18}/></DirectPageLink>}</div></footer>
  </aside>;
}
export function SupplierInboxEmpty(){return <div className="supplier-inbox-empty"><Mail size={46} strokeWidth={1.3}/><strong>Select an email</strong><p>Read messages and open their documents here.</p></div>}
