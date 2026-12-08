import {DirectPageLink} from './direct-page-link';
import {SummaryRefresh} from './checkout-summary-refresh';
import {checkoutOutstandingHref,checkoutWorkGroups,outstandingCheckoutRooms,type BriefingRoom,type CheckoutWork} from '@/lib/daily-briefing';
import {loadOutstandingCheckoutSource} from '@/lib/checkout-outstanding.server';
import type {Profile} from '@/lib/types';

export type OutstandingQuery={work?:string;assignee?:string};
export async function CheckoutOutstanding({profile,query}:{profile:Profile;query:OutstandingQuery}){
 let rooms:BriefingRoom[];
 try{rooms=await loadOutstandingCheckoutSource(profile);}catch{return <p className="error" role="alert">Unable to load outstanding rooms. Please refresh. No totals are available.</p>;}
 const elevated=['admin','management_viewer'].includes(profile.role);
 const work:CheckoutWork=profile.role==='cleaner'?'cleaner':profile.role==='maintenance_staff'?'maintenance':query.work==='cleaner'?'cleaner':'maintenance';
 const repair=outstandingCheckoutRooms(rooms,profile.role,profile.id,'maintenance');
 const cleaning=outstandingCheckoutRooms(rooms,profile.role,profile.id,'cleaner');
 const current=work==='maintenance'?repair:cleaning,groups=checkoutWorkGroups(current,work);
 const assignee=elevated?query.assignee:undefined;
 const visible=assignee?current.filter(r=>(work==='maintenance'?r.assigned_to:r.cleaner_id)===(assignee==='unassigned'?null:assignee)):current;
 const base=elevated?'/admin':'/staff';
 return <>
  <p className="subtle">Current batch · Each room counted once · Separate from ordinary Complaints.</p>
  <SummaryRefresh/>
  <div className="checkout-page-actions" style={{display:'flex',gap:12,flexWrap:'wrap',marginBottom:16}}>
   {(elevated||profile.role==='maintenance_staff')&&<DirectPageLink className="button secondary" href={checkoutOutstandingHref(profile.role,'maintenance')}>Maintenance · {repair.length} {repair.length===1?'room':'rooms'}</DirectPageLink>}
   {(elevated||profile.role==='cleaner')&&<DirectPageLink className="button secondary" href={checkoutOutstandingHref(profile.role,'cleaner')}>Cleaner · {cleaning.length} {cleaning.length===1?'room':'rooms'}</DirectPageLink>}
   <DirectPageLink className="button secondary" href={`${base}/checkouts`}>All Check-out Rooms</DirectPageLink>
  </div>
  {elevated&&<section className="panel" aria-label="Outstanding rooms by staff">
   <h3>{work==='maintenance'?'Maintenance':'Cleaner'} · By staff</h3>
   <div style={{display:'flex',flexWrap:'wrap',gap:10}}>
    <DirectPageLink className="button secondary" href={checkoutOutstandingHref(profile.role,work)}>All staff · {current.length}</DirectPageLink>
    {groups.map(g=><DirectPageLink key={g.id} className="button secondary" href={checkoutOutstandingHref(profile.role,work,g.id)}>{g.name} · {g.count}</DirectPageLink>)}
   </div>
  </section>}
  <section className="panel list-panel" aria-label="Outstanding room list">
   <h2>{work==='maintenance'?'Pending Repair':'Pending Cleaning'} · {visible.length} {visible.length===1?'room':'rooms'}{assignee?` · ${groups.find(g=>g.id===assignee)?.name??'Selected staff'}`:''}</h2>
   {work==='cleaner'&&<p className="subtle">Rooms handed over to a cleaner and awaiting completion.</p>}
   <div className="mobile-cards" style={{display:'grid'}}>
    {visible.map(room=>{
     const person=work==='maintenance'?room.assignee:room.cleaner;
     const name=(Array.isArray(person)?person[0]:person)?.full_name??'Unassigned';
     return <DirectPageLink key={room.id} href={`${base}/checkouts/${room.id}`} className="panel record-card">
      <div className="record-head" style={{flexWrap:'wrap'}}><strong>{room.block?.code?`Block ${room.block.code} · `:''}Room {room.room_no}</strong><span className="status-badge status-open">{work==='maintenance'?'Pending Repair':'Pending Cleaning'}</span></div>
      <p>{name}</p>
     </DirectPageLink>;
    })}
   </div>
   {!visible.length&&<p className="empty">No outstanding rooms in this view.</p>}
  </section>
 </>;
}
