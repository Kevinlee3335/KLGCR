"use client";

import {useEffect,useId,useRef} from "react";
import {Phone,X} from "lucide-react";
import {MembershipPhoto} from "./membership-photo";
import styles from "./membership-renewal-details.module.css";

export type RenewalDetails = {needsPhone:boolean;needsStudentCard:boolean};

export function MembershipPhoneField({autoFocus=false}:{autoFocus?:boolean}) {
 return <label>Phone number *<input name="phone_number" type="tel" autoComplete="tel" inputMode="tel" minLength={7} maxLength={40} placeholder="e.g. +60 12 345 6789" required autoFocus={autoFocus}/><small className={styles.help}>Enter your own phone number, including the country code.</small></label>;
}

export function MembershipRenewalDetails({needsPhone,needsStudentCard,pending,error,onClose}:RenewalDetails&{pending:boolean;error?:string;onClose:()=>void}) {
 const dialog=useRef<HTMLDialogElement>(null);
 const titleId=useId();
 useEffect(()=>{
  const element=dialog.current;
  element?.showModal();
  return ()=>element?.close();
 },[]);
 const title=needsPhone&&needsStudentCard?"Complete your membership details":needsStudentCard?"Add your student card":"Add your phone number";
 return <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId} onCancel={event=>{event.preventDefault();if(!pending)onClose();}}>
  <div className={styles.content}>
   <div className={styles.heading}><span className={styles.emblem}><Phone size={22} aria-hidden="true"/></span><button type="button" className={styles.close} aria-label="Close membership details" disabled={pending} onClick={onClose}><X size={22} aria-hidden="true"/></button></div>
   <h2 id={titleId}>{title}</h2>
   <p className={styles.subtitle}>Please add the missing details to continue your renewal. Your payment receipt stays selected.</p>
   {error&&<p className="error" role="alert">{error}</p>}
   <div className={styles.fields}>
    {needsPhone&&<MembershipPhoneField autoFocus/>}
    {needsStudentCard&&<MembershipPhoto studentCard/>}
   </div>
   <div className={styles.actions}><button type="submit" className="button" disabled={pending}>{pending?"Submitting…":"Save & continue renewal"}</button><button type="button" className="button secondary" disabled={pending} onClick={onClose}>Back to renewal</button></div>
  </div>
 </dialog>;
}
