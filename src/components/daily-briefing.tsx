'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {ClipboardList,RefreshCw,X,ChevronRight} from 'lucide-react';
import {createClient} from '@/lib/supabase/client';
import {incomingMailEvent} from '@/lib/incoming-mail-events';
import {briefingDate,type DailyBriefingData} from '@/lib/daily-briefing';
import styles from './daily-briefing.module.css';

export function DailyBriefing({userId}:{userId:string}){
 return <AccountBriefing key={userId} userId={userId}/>;
}

function AccountBriefing({userId}:{userId:string}){
 const viewedDayKey='klgcr:daily-briefing:viewed:'+userId;
 const [open,setOpen]=useState(false),[data,setData]=useState<DailyBriefingData|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(false);
 const dialog=useRef<HTMLDialogElement>(null),busy=useRef(false),queued=useRef(false),alive=useRef(true),abort=useRef<AbortController|null>(null),autoDay=useRef('');
 const load=useCallback(async(auto=false):Promise<void>=>{
  if(!alive.current)return;
  if(busy.current){if(!auto)queued.current=true;return;}
  busy.current=true;if(auto)autoDay.current=briefingDate();setLoading(true);
  const controller=new AbortController();abort.current=controller;const timeout=setTimeout(()=>controller.abort(),25000);
  const rememberViewedDay=(date:string)=>{
   if(date!==briefingDate()||abort.current!==controller)return;
   autoDay.current=date;
   try{sessionStorage.setItem(viewedDayKey,date);}catch{/* Continue with this page's in-memory marker when storage is unavailable. */}
  };
  try{
   if(auto){
    const response=await fetch('/api/daily-briefing?check=1',{cache:'no-store',signal:controller.signal});
    const check=await response.json();
    if(!response.ok||check.owner!==userId||typeof check.due!=='boolean')throw Error('Unable to check today’s briefing.');
    if(abort.current!==controller)return;
    if(!check.due){
     rememberViewedDay(check.date);
     return;
    }
   }
   const response=await fetch('/api/daily-briefing',{cache:'no-store',signal:controller.signal});
   const result=await response.json() as DailyBriefingData;
   if(!response.ok||result.owner!==userId||!Array.isArray(result.sections))throw Error('Unable to refresh Daily Briefing. Please retry.');
   if(!alive.current||abort.current!==controller)return;
   if(result.due===false){
    rememberViewedDay(result.date);
    if(auto)return;
   }
   // A failed source must not consume the daily appearance. Display its error
   // explicitly; retry can load the real counts without manufacturing zeros.
   if(result.due&&!result.sections.some(s=>s.error)){
    const claimed=await fetch('/api/daily-briefing',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({date:result.date}),signal:controller.signal});const claim=await claimed.json();
    if(!claimed.ok||typeof claim.claimed!=='boolean')throw Error('Unable to record today’s briefing. Please retry.');
    rememberViewedDay(result.date);
    if(auto&&!claim.claimed)return;
   }
   if(alive.current&&abort.current===controller){setData(result);setError('');if(auto)setOpen(true);}
  }catch(e){if(alive.current&&abort.current===controller){setError(e instanceof Error?e.message:'Unable to load Daily Briefing.');if(auto)autoDay.current='';}}
  finally{clearTimeout(timeout);if(alive.current&&abort.current===controller){busy.current=false;setLoading(false);if(queued.current){queued.current=false;void load();}}}
 },[userId,viewedDayKey]);
 useEffect(()=>{
  alive.current=true;
  try{autoDay.current=sessionStorage.getItem(viewedDayKey)||'';}catch{autoDay.current='';}
  const check=()=>{if(document.visibilityState==='hidden')return;const day=briefingDate();if(autoDay.current!==day){void load(true);}};
  check();window.addEventListener('focus',check);document.addEventListener('visibilitychange',check);const timer=setInterval(check,60000);
  return()=>{alive.current=false;abort.current?.abort();abort.current=null;busy.current=false;queued.current=false;clearInterval(timer);window.removeEventListener('focus',check);document.removeEventListener('visibilitychange',check);};
 },[load,viewedDayKey]);
 useEffect(()=>{const el=dialog.current;if(open&&!el?.open)el?.showModal();else if(!open&&el?.open)el.close();},[open]);
 useEffect(()=>{
  if(!open)return;
  const previous=document.body.style.overflow;document.body.style.overflow='hidden';
  const refresh=()=>{if(document.visibilityState==='visible')void load();};
  const db=createClient();let debounce:ReturnType<typeof setTimeout>|undefined;
  const invalidate=()=>{clearTimeout(debounce);debounce=setTimeout(refresh,600);};
  let channel=db.channel('daily-briefing-'+userId);
  for(const table of ['complaints','maintenance_jobs','checkout_rooms','checkout_defects','appointments','admin_daily_tasks','material_requests','payment_mail_messages','membership_payments','membership_requests','billing_run_approvals','document_verifications','compliance_cycle_documents','unifi_invoices','inventory_purchase_orders'])channel=channel.on('postgres_changes',{event:'*',schema:'public',table},invalidate);
  channel.subscribe();
  const timer=setInterval(refresh,30000);window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);window.addEventListener(incomingMailEvent,invalidate);
  return()=>{document.body.style.overflow=previous;clearTimeout(debounce);clearInterval(timer);void db.removeChannel(channel);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);window.removeEventListener(incomingMailEvent,invalidate);};
 },[open,load,userId]);
 const close=()=>setOpen(false);
 const date=data?new Date(data.date+'T12:00:00+08:00').toLocaleDateString('en-MY',{timeZone:'Asia/Kuala_Lumpur',weekday:'long',day:'numeric',month:'long',year:'numeric'}):'';
 return <>
  <button type="button" className={styles.launch} onClick={()=>{setOpen(true);void load();}} aria-label="Open Daily Briefing"><ClipboardList size={18}/><span>Daily Briefing</span>{error&&<i aria-label="Refresh needed"/>}</button>
  <dialog ref={dialog} className={styles.dialog} aria-labelledby="daily-briefing-title" onCancel={close} onClose={close}>
   <header className={styles.header}><div><span className={styles.brand}>KLGCR</span><span className={styles.eyebrow}>DAILY BRIEFING</span></div><button type="button" onClick={close} aria-label="Close Daily Briefing"><X size={21}/></button></header>
   <div className={styles.body}>
    <p className={styles.date}>{date} {date&&'· MYT'}</p>
    <h2 id="daily-briefing-title">{data?`Hello, ${data.name}`:'Daily Briefing'}</h2>
    <p className={styles.intro}>Here is what needs your attention today.</p>
    {loading&&<p role="status" className={styles.status}>Refreshing current records…</p>}
    {error&&<p role="alert" className={styles.error}>{error} {data&&'Previously loaded counts may have changed.'}</p>}
    {data?.sections.map(section=><section key={section.title} className={styles.section} aria-label={section.title}><h3>{section.title}</h3>{section.error?<p role="alert" className={styles.error}>{section.error}</p>:section.items.map(item=><a key={item.label} href={item.href} className={styles.row}><span><strong>{item.label}</strong>{item.detail&&<small>{item.detail}</small>}</span><b className={item.count?styles.count:styles.zero}>{item.count}</b><ChevronRight size={17}/></a>)}</section>)}
    {data&&!error&&!data.sections.some(s=>s.error)&&data.sections.every(s=>s.items.every(i=>i.count===0))&&<p className={styles.empty}>You’re all caught up.</p>}
   </div>
   <footer className={styles.footer}><small>{data?`Updated ${new Date(data.updatedAt).toLocaleTimeString('en-MY',{timeZone:'Asia/Kuala_Lumpur',hour:'2-digit',minute:'2-digit',second:'2-digit'})} MYT`:'Your current work summary'}<br/>Closing does not complete any work.</small><div><button type="button" className="button secondary" disabled={loading} onClick={()=>void load()}><RefreshCw size={15}/> Refresh</button><button type="button" className="button" onClick={close}>Close</button></div></footer>
  </dialog>
 </>;
}
