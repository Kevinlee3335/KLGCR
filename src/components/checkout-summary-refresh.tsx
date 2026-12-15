"use client";
import {useEffect,useTransition} from "react";
import {useRouter} from "next/navigation";
export function SummaryRefresh({automaticOnly=false}:{automaticOnly?:boolean}={}){
 const router=useRouter(),[pending,start]=useTransition();
 useEffect(()=>{
  let lastRefresh=-Infinity;
  const refresh=()=>{
   if(document.visibilityState!=="visible")return;
   const now=Date.now();
   // A tab return can dispatch focus and visibilitychange together. Avoid
   // issuing the same silent refresh twice, without changing the legacy UI.
   if(automaticOnly&&now-lastRefresh<500)return;
   lastRefresh=now;router.refresh();
  };
  const timer=window.setInterval(refresh,60000);
  window.addEventListener("focus",refresh);
  if(automaticOnly)document.addEventListener("visibilitychange",refresh);
  return()=>{clearInterval(timer);window.removeEventListener("focus",refresh);if(automaticOnly)document.removeEventListener("visibilitychange",refresh);};
 },[router,automaticOnly]);
 if(automaticOnly)return null;
 return <div className="checkout-page-actions" style={{marginBottom:16}}><button className="button secondary" disabled={pending} onClick={()=>start(()=>router.refresh())}>{pending?"Refreshing…":"Refresh status"}</button><span className="subtle">Updates every minute and when you return to this page.</span></div>;
}
