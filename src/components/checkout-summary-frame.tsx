"use client";
import {useEffect,useRef} from "react";
import {useRouter} from "next/navigation";
import type {ImportedCheckoutReport} from "@/lib/checkout-imported-summary";
export function CheckoutSummaryFrame({blocks,reports,fullPage=false}:{blocks:"AB"|"CD";reports:ImportedCheckoutReport[];fullPage?:boolean}) {
 const frame=useRef<HTMLIFrameElement>(null),router=useRouter();
 const send=()=>frame.current?.contentWindow?.postMessage({type:"klg-inspection-records",records:[],importedReports:reports},window.location.origin);
 useEffect(()=>{frame.current?.contentWindow?.postMessage({type:"klg-inspection-records",records:[],importedReports:reports},window.location.origin);},[reports]);
 useEffect(()=>{const receive=(event:MessageEvent)=>{if(event.origin===window.location.origin&&event.source===frame.current?.contentWindow&&event.data?.type==="klg-inspection-refresh")router.refresh();};window.addEventListener("message",receive);return()=>window.removeEventListener("message",receive);},[router]);
 const wide = fullPage && blocks === "AB";
 return <iframe key={blocks} ref={frame} onLoad={send} src={`/checkout-${blocks.toLowerCase()}-inspection.html?summary=1${wide ? "&layout=wide" : ""}`} title={`Block ${blocks} Summary · View only`} className={wide ? "utm-summary-frame" : undefined} style={wide ? undefined : {width:"100%",height:"calc(100dvh - 200px)",minHeight:600,border:"1px solid #e7e0d0",borderRadius:16}}/>;
}
