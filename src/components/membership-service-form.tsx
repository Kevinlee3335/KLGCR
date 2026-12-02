"use client";
import { useActionState,useId,useState,useEffect,startTransition } from "react";
import { UploadCloud } from "lucide-react";
import { MembershipReceiptSample } from "./membership-receipt-sample";
import { MembershipPayment } from "./membership-payment";
import { MembershipRenewalDetails,type RenewalDetails } from "./membership-renewal-details";
import { submitPublicMemberRequest } from "@/app/membership/actions";
export function MembershipServiceForm({intent,receiptOptional}:{intent:"renew"|"cancel";receiptOptional:boolean}) {
 const [details,setDetails]=useState<RenewalDetails|null>(null);
 const [state,action,pending]=useActionState(submitPublicMemberRequest,{error:"",success:""});
 const [fileName,setFileName]=useState("");const id=useId();
 useEffect(()=>{if(state.needsPhone||state.needsStudentCard)setDetails(previous=>({needsPhone:!!state.needsPhone||!!previous?.needsPhone,needsStudentCard:!!state.needsStudentCard||!!previous?.needsStudentCard}));else if(state.success)setDetails(null);},[state]);
 return <form className="membership-form" onSubmit={event=>{event.preventDefault();if(pending)return;const values=new FormData(event.currentTarget);startTransition(()=>action(values));}}>
  <input type="hidden" name="intent" value={intent}/>
  {state.error && !details && <p className="error wide" role="alert">{state.error}</p>}
  {state.success && <p className="success wide" role="status">{state.success}</p>}
  <label>Full name<input name="full_name" autoComplete="name" maxLength={200} required/></label>
  <label>Identification type<select name="id_type"><option>IC</option><option>Passport</option></select></label>
  <label>IC / Passport number<input name="identification" maxLength={200} required/></label>
  <label>Email address<input name="email" type="email" autoComplete="email" maxLength={254} required/></label>
  <p className="fee-note wide">Use the full name, IC / Passport number and email address registered with your membership. Management will verify your request. A confirmation email is sent only after Admin approval. If your details have changed, contact the Management Office.</p>
  {intent==="renew" && <><p className="fee-note wide">Monthly renewal: <strong>RM40</strong>. Management will match your details and verify your payment.</p><MembershipPayment amount={40}/><div className="wide receipt-example-layout"><label className="receipt-field" htmlFor={id}><span>Payment receipt {receiptOptional && <span className="receipt-optional">Optional during testing</span>}</span><span className={`receipt-upload${fileName?" has-file":""}`}><UploadCloud size={26} aria-hidden="true"/><span className="receipt-upload-copy"><strong>{fileName||"Upload payment receipt"}</strong><small>JPG, PNG or PDF · Maximum 3 MB</small></span><span className="receipt-browse">Browse files</span><input id={id} name="receipt" type="file" accept="image/jpeg,image/png,application/pdf" required={!receiptOptional} onChange={event=>setFileName(event.currentTarget.files?.[0]?.name||"")}/></span></label><MembershipReceiptSample/></div></>}
  <label className="wide member-consent"><input type="checkbox" name="consent" value="yes" required/>{intent==="renew"?"I confirm these are my membership details and any uploaded receipt is accurate.":"I request cancellation of my membership and understand Management must verify this request."}</label>
  <div hidden aria-hidden="true"><input name="website" tabIndex={-1} autoComplete="off"/></div>
  <div className="wide"><button type="submit" className="button" disabled={pending}>{pending?"Submitting…":intent==="renew"?"Submit renewal":"Submit cancellation request"}</button></div>
 {intent==="renew"&&details&&<MembershipRenewalDetails {...details} pending={pending} error={state.error} onClose={()=>setDetails(null)}/>}
 </form>;
}
