"use client";
import {useState} from "react";
import {checkoutFindingComplete,checkoutReportProgress,type ImportedCheckoutReport} from "@/lib/checkout-imported-summary";
import {CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS} from "@/lib/checkout-occupancy-exception";
import {checkoutStatusLabel,checkoutDefectStatusLabel,type CheckoutStatus} from "@/lib/checkouts";
export function CheckoutSummaryTable({reports}:{reports:ImportedCheckoutReport[]}) {
 const [block,setBlock]=useState("All"),[search,setSearch]=useState("");
 const latest=new Map<string,ImportedCheckoutReport>();
 for(const report of reports){const old=latest.get(report.roomNo);if(!old||report.createdAt>old.createdAt)latest.set(report.roomNo,report);}
 const rows=[...latest.values()].filter(r=>(block==="All"||r.block===block)&&r.roomNo.includes(search.toUpperCase().replace(/\s/g,""))).sort((a,b)=>a.roomNo.localeCompare(b.roomNo)||b.createdAt.localeCompare(a.createdAt));
 const done=(r:ImportedCheckoutReport,d:ImportedCheckoutReport["defects"][number])=>!d.occupancyException&&(d.completed??checkoutFindingComplete(r.roomStatus,d,undefined,r.occupancyException));
 return <><div className="checkout-page-actions" style={{marginBottom:16}}><label>Block <select aria-label="Block" value={block} onChange={e=>setBlock(e.target.value)}>{["All","A","B","C","D"].map(b=><option key={b}>{b}</option>)}</select></label><label>Search room <input aria-label="Search room" value={search} onChange={e=>setSearch(e.target.value)} placeholder="A101 / B610"/></label></div><p className="subtle">✅ Done · ❌ Pending · — No reported work. Done % counts KLG repair and Cleaner findings. UTM SPACE reference items are listed separately.</p><div className="table-scroll" style={{overflowX:"auto"}}><table><thead><tr><th>Room</th><th>Status</th><th>Maintenance</th><th>Cleaner</th><th>Ready for Occupancy</th><th>Done %</th><th>Reported findings</th></tr></thead><tbody>{rows.map(r=>{
 const work=r.defects.filter(d=>d.work_scope!=="utmspace_reference"),repair=work.filter(d=>d.work_scope!=="housekeeping"),progress=checkoutReportProgress(r),ready=r.roomStatus==="ready_for_occupancy";
 return <tr key={r.checkoutId}><td><strong>{r.roomNo}</strong></td><td>{checkoutStatusLabel[r.roomStatus as CheckoutStatus]||"Pending"}</td><td>{repair.length?repair.every(d=>done(r,d))?"✅":"❌":"—"}</td><td>{r.occupancyException?CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS:ready?"✅":"❌"}</td><td>{ready?"✅":"❌"}{r.occupancyException&&<small style={{display:"block"}}>{r.occupancyException}</small>}</td><td><strong>{progress.percent===null?"—":progress.percent+"%"}</strong>{progress.total>0&&<small style={{display:"block"}}>{progress.completed}/{progress.total}</small>}</td><td><details><summary>{r.defects.length} findings</summary><ul>{r.defects.map(d=><li key={d.id}>{d.work_scope==="utmspace_reference"?"UTM SPACE · Reference":done(r,d)?"✅":"❌"} {d.description}{d.work_scope!=="utmspace_reference"&&<small> · {d.occupancyException?CHECKOUT_OCCUPANCY_EXCEPTION_CLEANING_STATUS:checkoutDefectStatusLabel({...d,status:done(r,d)?"rectified":d.status})}</small>}{d.sourceId&&<small> · {d.sourceId}</small>}</li>)}</ul></details></td></tr>;
 })}</tbody></table></div>{!rows.length&&<p>No rooms found in the current batch.</p>}</>;
}

