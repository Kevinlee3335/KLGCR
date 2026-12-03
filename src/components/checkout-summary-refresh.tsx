"use client";
import {useEffect,useTransition} from "react";
import {useRouter} from "next/navigation";
export function SummaryRefresh(){
 const router=useRouter(),[pending,start]=useTransition();
 useEffect(()=>{const refresh=()=>{if(document.visibilityState==="visible")router.refresh();};const timer=window.setInterval(refresh,60000);window.addEventListener("focus",refresh);return()=>{clearInterval(timer);window.removeEventListener("focus",refresh);};},[router]);
 return <div className="checkout-page-actions" style={{marginBottom:16}}><button className="button secondary" disabled={pending} onClick={()=>start(()=>router.refresh())}>{pending?"Refreshing…":"Refresh status"}</button><span className="subtle">Updates every minute and when you return to this page.</span></div>;
}
