import { Suspense } from "react";
import { DirectPageLink } from "@/components/direct-page-link";
import { WhatsAppPhoneLink } from "@/components/whatsapp-phone-link";
import "./membership-compact.css";
import {List,FileText,Users,UserPlus} from "lucide-react";
import { after } from "next/server";
import { deliverMembershipEmails } from "@/lib/membership-email";
import { AppShell } from "@/components/app-shell";
import { SubmitButton } from "@/components/submit-button";
import { MembershipPhoto } from "@/components/membership-photo";
import { GymDepositPanel } from "@/components/gym-deposit-panel";
import { GymExpiryReminderStatus } from "@/components/gym-expiry-reminder-status";
import { requireRole } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { appOrigin, membershipEnabled, memberStatus, malaysiaDay, receiptOptionalForTesting, membershipEmailConfigured } from "@/lib/membership";
import { selectedMemberMonth, memberMonthLabel, memberMonthUrl } from "@/lib/membership-month-list";
import { reviewPayment, retryMembershipEmails, reviewMemberRequest, updateMemberStatus, replaceMemberPhoto } from "./actions";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
const mediaHref = (kind: "payment-receipt" | "request-receipt" | "member-photo" | "student-card" | "request-student-card", id: string) =>
 `/api/membership/admin-media/${kind}/${encodeURIComponent(id)}`;

function StudentCardPreview({id,submitted=false}:{id:string;submitted?:boolean}) {
 const href=mediaHref(submitted?"request-student-card":"student-card",id);
 return <a href={href} target="_blank" rel="noreferrer" aria-label={submitted?"Enlarge submitted student card":"Enlarge student card"} style={{display:"block",width:"100%",maxWidth:480,marginTop:12}}>
  <img src={href} alt={submitted?"Submitted student card":"Student card"} loading="lazy" referrerPolicy="no-referrer" style={{display:"block",width:"100%",maxHeight:360,objectFit:"contain",border:"1px solid var(--line)",borderRadius:12}}/>
  <small className="subtle">Click photo to enlarge</small>
 </a>;
}

type Database = ReturnType<typeof createAdminClient>;
type Search = { q?: string; status?: string; page?: string; id?: string; error?: string; success?: string; paymentPage?: string; month?: string; year?: string };
type OverviewProps = { db: Database; search: Search; page: number; q: string; today: string; month: string };
const memberListUrl = (page: number, q: string, status: string | undefined, month: string) => memberMonthUrl(month, {page, q, status});

export default async function MembersPage({ searchParams }: { searchParams: Promise<Search> }) {
 const profile = await requireRole(["admin"]);
 if (!membershipEnabled()) return <AppShell profile={profile} title="Membership"><section className="panel"><h2>Membership setup</h2><p>The membership module is awaiting database and email configuration. Public registration is disabled until setup is verified.</p></section></AppShell>;
 const search = await searchParams;
 const page = Math.max(1,Math.min(100000,Number(search.page)||1));
 const q = (search.q || "").replace(/[^\p{L}\p{N}@.\s-]/gu,"").slice(0,100);
 const today = malaysiaDay();
 const month = selectedMemberMonth(search.month, search.year, today);
 const db = createAdminClient();
 const selected = search.id && /^[a-f0-9-]{36}$/.test(search.id) ? search.id : null;
 const errorText = search.error === "photo" ? "Unable to replace the photo. Please choose a valid JPG or PNG image and try again." : search.error === "member_number" ? "Enter a member number (up to 50 characters) before approving Non Residence registration. Each number must be unique." : search.error === "status" ? "Status could not be changed. Refresh the member record, choose a different status and enter a reason with confirmation. Pending members need payment approval; expired members need an approved renewal before activation." : search.error === "verify" ? "Confirm payment was received before approving." : search.error === "reason" ? "Enter a reason before rejecting." : "Review could not be saved. The payment may already be reviewed, the membership may be cancelled, or its payment month has passed. Refresh and check the record.";
 return <AppShell profile={profile} title="Membership"><div className={`membership-admin${selected ? " member-detail-view" : ""}`}>
  <div className="section-head membership-overview-head"><div><p className="eyebrow">REGISTRATION & RENEWALS</p><h2>Membership</h2><p className="subtle">RM40 per month · RM10 Access Card Deposit for Non Residence · Pay cash at the Management Office</p></div><nav className="membership-toolbar" aria-label="Membership tools"><DirectPageLink className="button secondary" href="/admin/members/payment-list"><List size={14}/>Payment list</DirectPageLink><DirectPageLink className="button secondary" href="/admin/members/deposits"><FileText size={14}/>Deposits & refunds</DirectPageLink><DirectPageLink className="button secondary" href="/admin/members/master-report"><FileText size={14}/>Master report</DirectPageLink><DirectPageLink className="button secondary" href="/admin/members/committee-reports"><FileText size={14}/>Committee report</DirectPageLink><DirectPageLink className="button secondary" href="/gym"><Users size={14}/>Gym patrol</DirectPageLink><DirectPageLink className="button" href="/membership/register" target="_blank"><UserPlus size={14}/>Registration</DirectPageLink></nav></div>
  {search.error && <div className="error" role="alert" style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:16}}><div><strong>Previous action notice</strong><p style={{margin:"6px 0 0"}}>{errorText}</p><small>This notice relates to the previous action. Check the current record status below before trying again.</small></div><DirectPageLink href={memberListUrl(page,q,search.status,month)} className="button secondary" style={{flexShrink:0}}>Dismiss</DirectPageLink></div>}{search.success && <p role="status">{search.success==="photo" ? "Photo replaced successfully." : search.success==="status" ? "Membership status updated. Follow up on the physical access card." : "Payment review saved."}</p>}

  {selected ? <Suspense key={selected} fallback={<p role="status">Loading member profile…</p>}>
    <MemberProfile db={db} selected={selected} search={search} page={page} q={q} today={today} month={month} />
  </Suspense> : <MemberOverview db={db} search={search} page={page} q={q} today={today} month={month} />}
 </div></AppShell>;
}

async function MemberProfile({ db, selected, search, page, q, today, month }: OverviewProps & { selected: string }) {
 const detail = await db.from("memberships").select("full_name,email,id_type,identification,gender,nationality,room_no,student_id,address,member_type,status,starts_on,expires_on,photo_path,emergency_contact,emergency_relationship,access_card_path,member_number,phone_number,student_card_path").eq("id",selected).maybeSingle();

 if (!detail.data) return <MemberOverview db={db} search={search} page={page} q={q} today={today} month={month} />;
 const paymentPage = Math.max(1,Math.min(100000,Number(search.paymentPage)||1));
 return <section className="panel member-profile">
   <div className="member-profile-heading"><div><p className="eyebrow">MEMBER PROFILE</p><h2>{detail.data.full_name}</h2><p className="subtle">{detail.data.email}</p></div><DirectPageLink className="button secondary button-link" href={memberListUrl(page,q,search.status,month)}>Back to members</DirectPageLink></div>
   <div className="member-profile-layout"><aside className="member-identity">
    <Suspense fallback={<p role="status">Loading personal photo…</p>}>
      <ProfilePhoto db={db} path={detail.data.photo_path} name={detail.data.full_name} />
    </Suspense>
    <details><summary>Replace personal photo</summary><form action={replaceMemberPhoto}><input type="hidden" name="member" value={selected}/><input type="hidden" name="kind" value="personal"/><MembershipPhoto/><SubmitButton pendingText="Saving photo…">Save personal photo</SubmitButton></form></details>
    <span className={`member-state member-state-${detail.data.status}`}>{memberStatus(detail.data,today)}</span>
    <p>{detail.data.member_type==="outsider" ? "Non Residence" : "Residence tenant"}</p><small>Valid from</small><strong>{detail.data.starts_on || "—"}</strong><small>Valid until</small><strong>{detail.data.expires_on ? new Date(detail.data.expires_on+"T00:00:00+08:00").toLocaleDateString("en-MY",{day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Kuala_Lumpur"}) : "Not activated"}</strong>
   </aside><div className="member-profile-info"><h3>Personal information</h3><dl className="member-info-grid">{[
    ["Full name",detail.data.full_name],["Email address",detail.data.email],["Phone number",detail.data.phone_number],["Identification type",detail.data.id_type],["IC / Passport number",detail.data.identification],["Gender",detail.data.gender],["Nationality",detail.data.nationality],["Student ID",detail.data.student_id],[detail.data.member_type === "resident" ? "ROOM NO" : "Address",detail.data.member_type === "resident" ? detail.data.room_no : detail.data.address||detail.data.room_no],["Member number",detail.data.member_number],
   ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{label === "Phone number" ? <WhatsAppPhoneLink phone={value} fallback="Not provided"/> : value || "Not provided"}</dd></div>)}</dl>
   <div className="member-emergency"><h3>Emergency contact</h3><dl className="member-info-grid"><div><dt>Contact number</dt><dd><WhatsAppPhoneLink phone={detail.data.emergency_contact} fallback="Not provided"/></dd></div><div><dt>Relationship</dt><dd>{detail.data.emergency_relationship || "Not provided"}</dd></div></dl></div>
   </div></div>

   <div className="member-history"><h3>Manage membership status</h3><p className="subtle">Changes do not extend validity or approve payment. Management must activate or block the physical access card separately.</p>
   {detail.data.status==="pending" ? <p>Approve the initial payment before managing membership status.</p> : <form action={updateMemberStatus} className="member-status-form" style={{display:"grid",gap:12,maxWidth:620}}>
    <input type="hidden" name="member" value={selected}/><input type="hidden" name="expected" value={detail.data.status}/>
    <label>Status<select name="status" defaultValue={detail.data.status} required><option value="active" disabled={!detail.data.expires_on || detail.data.expires_on<today}>Active</option><option value="suspended">Suspended</option><option value="cancelled">Cancelled</option></select></label>
    <label>Reason<textarea name="note" required maxLength={1000} rows={3}/></label>
    <label><input type="checkbox" name="confirmed" value="yes" required/> I confirm this status change and will update the access card accordingly.</label>
    <SubmitButton pendingText="Saving status…">Save status</SubmitButton>
   </form>}</div>
   {detail.data.member_type === "outsider" && <div className="member-history"><h3>Student card</h3>{detail.data.student_card_path ? <StudentCardPreview id={selected}/> : <p className="subtle">Not provided. Required at the next renewal.</p>}</div>}
   <div className="member-history"><h3>Access Card</h3><Suspense fallback={null}><AccessCard db={db} path={detail.data.access_card_path} /></Suspense><details><summary>Replace access card photo</summary><form action={replaceMemberPhoto}><input type="hidden" name="member" value={selected!}/><input type="hidden" name="kind" value="card"/><MembershipPhoto accessCard/><SubmitButton pendingText="Saving photo…">Save access card photo</SubmitButton></form></details></div>
   <Suspense key={paymentPage} fallback={<p role="status">Loading payment records…</p>}>
     <PaymentRecords db={db} selected={selected} paymentPage={paymentPage} context={{month,page,q,status:search.status}} />
   </Suspense>
   {detail.data.member_type === "outsider" && <GymExpiryReminderStatus memberId={selected}/>}
   <GymDepositPanel member={{id:selected,name:detail.data.full_name,memberType:detail.data.member_type}}/>
   <Suspense fallback={<p role="status">Loading activity history…</p>}><Activity db={db} selected={selected} /></Suspense>
 </section>;
}

async function ProfilePhoto({ db, path, name }: { db: Database; path: string | null; name: string }) {
 const detailPhoto = path ? await db.storage.from("membership-photos").createSignedUrl(path, 300) : null;
 return detailPhoto?.data?.signedUrl ? <a href={detailPhoto.data.signedUrl} target="_blank" rel="noreferrer"><img className="member-portrait" src={detailPhoto.data.signedUrl} alt={`Personal photo of ${name}`}/></a> : <div className="member-portrait member-portrait-empty"><strong>{name.split(/\s+/).map((part:string)=>part[0]).slice(0,2).join("")}</strong><span>No photo uploaded</span></div>;
}

async function AccessCard({ db, path }: { db: Database; path: string | null }) {
 if (!path) return null;
 const detailCard = await db.storage.from("membership-photos").createSignedUrl(path, 300);
 return detailCard?.data?.signedUrl && <div><p className="subtle">Use the code printed at the bottom to activate the card.</p><a href={detailCard.data.signedUrl} target="_blank" rel="noreferrer"><img loading="lazy" src={detailCard.data.signedUrl} alt="Uploaded Access Card including activation code" style={{width:"100%",maxWidth:620,height:"auto",borderRadius:12}}/><p className="text-link">Open full-size card ↗</p></a></div>;
}

async function PaymentRecords({ db, selected, paymentPage, context }: { db: Database; selected: string; paymentPage: number; context: {month:string;page:number;q:string;status?:string} }) {
 const paymentOffset = (paymentPage-1)*25;
 const [paymentHistory, renewalUploads] = await Promise.all([
  db.from("membership_payments").select("id,kind,period_start,amount,receipt_path,status,review_note,reviewed_at,created_at",{count:"exact"}).eq("member_id",selected).order("created_at",{ascending:false}).range(paymentOffset,paymentOffset+24),
  db.from("membership_requests").select("id,receipt_path,status,review_note,reviewed_at,created_at",{count:"exact"}).eq("member_id",selected).eq("request_type","renew").neq("status","approved").order("created_at",{ascending:false}).range(paymentOffset,paymentOffset+24),
 ]);
 const paymentRows = [
  ...(paymentHistory?.data||[]).map(row=>({...row,source:"payment" as const})),
  ...(renewalUploads?.data||[]).map(row=>({...row,kind:"renewal",period_start:null,amount:40,source:"request" as const})),
 ].sort((a,b)=>b.created_at.localeCompare(a.created_at));
 const paymentHasNext = Math.max(paymentHistory?.count||0,renewalUploads?.count||0)>paymentPage*25;
 const paymentPageUrl = (p:number)=>`${memberMonthUrl(context.month,{...context,id:selected,paymentPage:p})}#payment-records`;
 return <div className="member-history" id="payment-records"><div className="member-history-heading"><h3>Payment records</h3><span>Registration & renewals</span></div>
   {paymentHistory?.error || renewalUploads?.error ? <p className="error">Unable to load payment records. Please refresh.</p> : !paymentRows.length ? <p className="subtle">No payment records on this page.</p> : <div className="table-wrap"><table className="table"><thead><tr><th>Submitted</th><th>Type / Month</th><th>Amount</th><th>Status</th><th>Receipt</th><th>Review</th></tr></thead><tbody>{paymentRows.map(row=><tr key={row.source+row.id}><td>{new Date(row.created_at).toLocaleString("en-MY",{day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kuala_Lumpur"})}</td><td>{row.kind==="renewal" ? "Renewal" : "Registration"}<br/><small>{row.period_start ? row.period_start.slice(0,7) : "Month assigned on approval"}</small></td><td>RM{Number(row.amount).toFixed(2)}</td><td><span className="badge">{row.status==="approved" ? "Approved" : row.status==="rejected" ? "Rejected" : row.status==="pending" || row.status==="pending_verification" ? "Pending review" : row.status.replaceAll("_"," ")}</span></td><td>{row.receipt_path ? <a className="text-link" href={mediaHref(row.source === "payment" ? "payment-receipt" : "request-receipt", row.id)} target="_blank" rel="noreferrer">View receipt ↗</a> : "No receipt uploaded"}</td><td style={{whiteSpace:"normal",minWidth:160,maxWidth:300,overflowWrap:"anywhere"}}>{row.review_note || "—"}{row.reviewed_at && <><br/><small>{new Date(row.reviewed_at).toLocaleString("en-MY",{timeZone:"Asia/Kuala_Lumpur"})}</small></>}</td></tr>)}</tbody></table></div>}
   <p className="subtle" style={{fontSize:12,marginTop:16}}>Open a receipt to generate its temporary viewing link.</p>
   {(paymentPage>1 || paymentHasNext) && <div className="actions">{paymentPage>1 && <DirectPageLink className="button secondary" href={paymentPageUrl(paymentPage-1)}>Previous records</DirectPageLink>}<span>Page {paymentPage}</span>{paymentHasNext && <DirectPageLink className="button secondary" href={paymentPageUrl(paymentPage+1)}>More records</DirectPageLink>}</div>}
   </div>;
}

async function Activity({ db, selected }: { db: Database; selected: string }) {
 const history = await db.from("membership_activity").select("id,event,actor_id,details,created_at,actor:profiles!membership_activity_actor_id_fkey(full_name)").eq("member_id",selected).order("created_at",{ascending:false}).limit(100);
 return <div className="member-history"><div className="member-history-heading"><h3>Activity history</h3><span>Latest updates</span></div>{history?.error ? <p className="error">Unable to load activity history.</p> : !history?.data?.length ? <p className="subtle">No activity recorded yet.</p> : <ol className="member-timeline">{history.data.map(event=>{
    const labels:Record<string,string>={payment_approved:"Payment approved",payment_rejected:"Payment rejected",receipt_submitted:"Payment receipt submitted",registration_submitted:"Registration submitted",rules_accepted:"Membership rules accepted",renewal_requested:"Renewal requested",cancelled:"Membership cancelled",status_changed:"Membership status changed",member_number_assigned:"Member number assigned",access_card_returned:"Access card returned"};
    const actor=event.actor as unknown as {full_name:string}|null;
    const data=event.details && typeof event.details==="object" && !Array.isArray(event.details) ? event.details as Record<string,unknown> : {};
    return <li key={event.id}><span className="member-timeline-dot"/><div><strong>{labels[event.event] || event.event.replaceAll("_"," ").replace(/^./,(c:string)=>c.toUpperCase())}</strong><p>{event.actor_id ? `Management · ${actor?.full_name || "Admin"}` : "Submitted by member"}{typeof data.amount==="number" ? ` · RM${data.amount}` : ""}{typeof data.period==="string" ? ` · Membership month: ${data.period.slice(0,7)}` : ""}</p>{event.event==="status_changed" && <p>{String(data.from || "")} → {String(data.to || "")}</p>}{typeof data.note==="string" && data.note.trim() && <p className="member-review-note">{data.note}</p>}{event.event==="rules_accepted" && Array.isArray(data.clauses) && <details><summary>View accepted rules</summary><ul>{data.clauses.filter((clause:unknown)=>typeof clause==="string").map((clause:string,index:number)=><li key={index}>{clause}</li>)}</ul></details>}</div><time dateTime={event.created_at}>{new Date(event.created_at).toLocaleString("en-MY",{day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kuala_Lumpur"})}</time></li>;
   })}</ol>}</div>;
}

function MemberOverview({db, search, page, q, today, month}: OverviewProps) {
 const registerUrl = `${appOrigin()}/membership/register`;
 const members = Promise.resolve(memberList(db, page, q, search.status, today, month));
 return <>
  <section className="grid-2" style={{alignItems:"start"}}><article className="panel"><h3>Registration link & QR code</h3><p><a href={registerUrl}>{registerUrl}</a></p><img src="/api/membership/qr" width="180" height="180" alt="Scan to register for membership"/><p><a className="button secondary" href="/api/membership/qr?download=1">Download QR code</a></p></article><Suspense fallback={<p role="status">Loading renewal reminders…</p>}><ReminderStatus db={db} /></Suspense></section>
  <GymExpiryReminderStatus/>
  <Suspense fallback={<p role="status">Loading member requests…</p>}><PublicRequests db={db} context={{month,page,q,status:search.status}} /></Suspense>
  <Suspense fallback={<p role="status">Loading pending payments…</p>}><PendingPayments db={db} context={{month,page,q,status:search.status}} /></Suspense>
  <section className="panel" id="member-list"><div className="section-head"><div><h3>Member list (<Suspense fallback="…"><MemberCount result={members} /></Suspense>)</h3><p className="subtle">{memberMonthLabel(month)} · New registrations and renewals for this membership month.</p></div><a className="button secondary" href="/admin/members/export">Download card blocking list</a></div>
   <MemberMonthControls month={month} today={today} q={q} status={search.status}/>
   <form className="member-list-search"><input type="hidden" name="month" value={month}/><input name="q" defaultValue={q} placeholder="Search name, email, room or member number" aria-label="Search members"/><select name="status" defaultValue={search.status || ""} aria-label="Membership status"><option value="">All members</option><option value="active">Active</option><option value="pending">Pending approval</option><option value="block">Cards to block</option><option value="suspended">Suspended</option><option value="cancelled">Cancelled</option></select><button className="button">Search / Filter</button></form>
   <Suspense key={JSON.stringify([page,q,search.status,month])} fallback={<p role="status">Loading members…</p>}>
     <MemberRows result={members} today={today} page={page} q={q} status={search.status} month={month}/>
   </Suspense>
  </section>
 </>;
}

function memberList(db: Database, page: number, q: string, status: string | undefined, today: string, month: string) {
 // Hide the three management-designated records from this list while retaining their payment history.
 const hiddenMembers = "(570968ea-cf06-4a36-8a6d-12233f665f1e,f9e0310c-24bd-432e-8a46-adf0875565dc,1ad08093-0e28-48bf-8675-f96ff35ee589)";
 let query = db.from("memberships").select("id,full_name,room_no,member_number,member_type,status,created_at,starts_on,expires_on,phone_number,membership_payments!inner(kind,period_start,status)",{count:"exact"}).not("id","in",hiddenMembers).eq("membership_payments.period_start",month+"-01").in("membership_payments.status",["approved","pending_verification"]).order("created_at",{ascending:false}).order("id");
 if (q) query = query.or(`full_name.ilike.%${q}%,email.ilike.%${q}%,room_no.ilike.%${q}%,member_number.ilike.%${q}%`);
 if (status === "block") query = query.or(`status.eq.cancelled,status.eq.suspended,and(status.eq.active,expires_on.lt.${today})`);
 else if (status === "active") query = query.eq("status","active").gte("expires_on",today).or(`starts_on.is.null,starts_on.lte.${today}`);
 else if (["pending","cancelled","suspended"].includes(status || "")) query = query.eq("status",status!);
 return query.range((page-1)*50,page*50-1);
}

type MemberResult = Promise<Awaited<ReturnType<typeof memberList>>>;
async function MemberCount({ result }: { result: MemberResult }) {
 const { count, error } = await result;
 return error ? "—" : count || 0;
}

function MemberMonthControls({month,today,q,status}: {month:string;today:string;q:string;status?:string}) {
 const year=Number(month.slice(0,4));
 const currentYear=Number(today.slice(0,4));
 const years=Array.from(new Set([year,...Array.from({length:Math.max(1,currentYear-2026+2)},(_,index)=>2026+index)])).sort((a,b)=>a-b);
 return <div className="member-month-controls"><form method="get" className="member-year-form"><input type="hidden" name="month" value={month}/><input type="hidden" name="q" value={q}/><input type="hidden" name="status" value={status||""}/><label>Year<select name="year" defaultValue={year} aria-label="Member list year">{years.map(value=><option key={value} value={value}>{value}</option>)}</select></label><button className="button secondary">View year</button></form><nav className="member-month-tabs" aria-label="Membership months">{Array.from({length:12},(_,index)=>`${year}-${String(index+1).padStart(2,"0")}`).map(value=><DirectPageLink key={value} href={`${memberMonthUrl(value,{q,status})}#member-list`} aria-current={value===month?"page":undefined}>{memberMonthLabel(value,true)}</DirectPageLink>)}</nav></div>;
}

async function MemberRows({ result, today, page, q, status, month }: { result: MemberResult; today: string; page: number; q: string; status?: string; month:string }) {
 const members = await result;
 if (members.error) return <p className="error">Unable to load membership records. Confirm the database setup and refresh.</p>;
 return <><div className="table-wrap member-list-wrap"><table className="table member-list-table"><thead><tr><th>Member</th><th>Room / Member no.</th><th>Phone number</th><th>Membership month</th><th>Registered</th><th>Valid until</th><th>Current status</th></tr></thead><tbody>{members.data?.map(member=>{
   const payments=member.membership_payments as {kind:string;status:string}[];
   const registration=payments?.some(payment=>payment.kind==="registration");
   const pending=payments?.every(payment=>payment.status!=="approved");
   return <tr key={member.id}><td><DirectPageLink href={memberMonthUrl(month,{page,q,status,id:member.id})}>{member.full_name}</DirectPageLink></td><td>{member.member_type === "outsider" ? member.member_number || "Not provided" : member.room_no || "Not provided"}</td><td><WhatsAppPhoneLink phone={member.phone_number} fallback="Not provided"/></td><td><div>{memberMonthLabel(month)}<small className="member-month-kind">{registration?"New registration":"Renewal"}{pending?" · Pending approval":""}</small></div></td><td>{new Date(member.created_at).toLocaleDateString("en-MY",{timeZone:"Asia/Kuala_Lumpur"})}</td><td>{member.expires_on || "—"}</td><td>{memberStatus(member,today)}</td></tr>;
 })}</tbody></table>{!members.data?.length && <p>No matching members for {memberMonthLabel(month)}.</p>}</div><p>Page {page} · {page>1 && <DirectPageLink href={`${memberListUrl(page-1,q,status,month)}#member-list`}>Previous</DirectPageLink>} {page*50<(members.count||0) && <DirectPageLink href={`${memberListUrl(page+1,q,status,month)}#member-list`}>Next</DirectPageLink>}</p></>;
}

async function ReminderStatus({ db }: { db: Database }) {
 const emails = await db.from("membership_emails").select("id,last_error",{count:"exact"}).eq("status","pending").limit(5);
 if (emails.error) return <p className="error">Unable to load renewal reminders. Please refresh.</p>;
 // Retry confirmations that were blocked before the email gateway was configured.
 if (membershipEmailConfigured() && emails.data?.some(email=>email.last_error==="disabled_or_missing_recipient")) {
  after(async()=>{try{await deliverMembershipEmails();}catch{console.error("Membership confirmation remains queued for retry.");}});
 }
 return <article className="panel"><h3>Residence renewal reminders</h3><p>Residence renewal reminders are queued on the third-last day of each month. Members who have renewed are excluded before delivery.</p><p>Pending membership emails: <strong>{emails.count || 0}</strong></p>{emails.data?.filter(email=>email.last_error).map(email=><p className="error" key={email.id}>Email pending: {email.last_error === "disabled_or_missing_recipient" ? "Email delivery is not enabled in this environment, or the recipient email is missing. Approval is saved; this message remains queued." : email.last_error}</p>)}<form action={retryMembershipEmails}><SubmitButton pendingText="Sending…">Retry pending emails</SubmitButton></form><p className="subtle">Access cards require Management action unless a door access integration is configured.</p></article>;
}

async function PublicRequests({ db, context }: { db: Database; context:{month:string;page:number;q:string;status?:string} }) {
 const publicRequests = await db.from("membership_requests").select("id,full_name,room_no,request_type,member_id,receipt_path,id_type,identification,email,phone_number,student_card_path").eq("status","pending").order("created_at").limit(50);
 return <section className="panel"><h3>Renewal & cancellation requests</h3>{publicRequests.error ? <p className="error">Unable to load requests.</p> : !publicRequests.data?.length ? <p>No requests awaiting review.</p> : publicRequests.data.map(request=><article key={request.id} style={{borderTop:"1px solid var(--line)",padding:"18px 0"}}><h4>{request.full_name} · {request.room_no} · {request.request_type==="renew"?"Renewal":"Cancellation"}</h4><p>{request.id_type} {request.identification} {request.email ? " · "+request.email : ""}</p>{request.member_id ? <DirectPageLink href={memberMonthUrl(context.month,{...context,id:request.member_id})}>View matched member</DirectPageLink> : <p className="error">No unique member match. Verify these details with the applicant before accepting a new request.</p>}{request.phone_number && <p>Phone number: <WhatsAppPhoneLink phone={request.phone_number}/></p>}{request.student_card_path && <StudentCardPreview id={request.id} submitted/>}{request.receipt_path && <p><a href={mediaHref("request-receipt", request.id)} target="_blank" rel="noreferrer">View receipt</a></p>}<form action={reviewMemberRequest}><input type="hidden" name="request" value={request.id}/><p><label><input type="checkbox" name="verified" value="yes"/> I verified the member&apos;s request and any required payment.</label></p><label>Review note / rejection reason<input name="note" maxLength={1000}/></label><p style={{display:"flex",gap:10}}><button className="button" name="decision" value="approve" disabled={!request.member_id || (request.request_type==="renew" && !request.receipt_path && !receiptOptionalForTesting())}>Approve request</button><button className="button secondary" name="decision" value="reject">Reject request</button></p></form></article>)}</section>;
}

async function PendingPayments({ db, context }: { db: Database; context:{month:string;page:number;q:string;status?:string} }) {
 const pending = await db.from("membership_payments").select("id,member_id,period_start,amount,receipt_path,created_at,memberships(full_name,room_no,email,photo_path,member_type,member_number,phone_number,student_card_path)",{count:"exact"}).eq("status","pending_verification").order("created_at").limit(50);
 if (pending.error) return <p className="error">Unable to load payments awaiting verification. Please refresh.</p>;
 return <section className="panel" id="payment-verification"><h3>Payment verification ({pending.count || 0})</h3><p className="subtle">Check the actual bank transaction before approval. Receipt file format checks do not confirm a bank transfer.</p>{pending.data?.length ? pending.data.map(payment=> {
   const member = payment.memberships as unknown as {full_name:string;room_no:string;email:string;member_type:string;member_number:string|null;photo_path:string|null;phone_number:string|null;student_card_path:string|null}|null;
   return <article key={payment.id} style={{borderTop:"1px solid var(--line)",padding:"18px 0"}}><h4><DirectPageLink href={memberMonthUrl(context.month,{...context,id:payment.member_id})}>{member?.full_name}</DirectPageLink> · {member?.room_no}</h4>{member?.phone_number && <p>Phone number: <WhatsAppPhoneLink phone={member.phone_number}/></p>}{member?.student_card_path && <StudentCardPreview id={payment.member_id}/>}{member?.photo_path && <p><a href={mediaHref("member-photo", payment.member_id)} target="_blank" rel="noreferrer">View personal photo</a></p>}<p>{member?.email} · {payment.period_start.slice(0,7)} · <strong>RM{payment.amount}</strong></p>{payment.receipt_path ? <a href={mediaHref("payment-receipt", payment.id)} target="_blank" rel="noreferrer">View receipt</a> : <p className="subtle">No receipt uploaded (test submission).</p>}<form action={reviewPayment}><input type="hidden" name="payment" value={payment.id}/><p><label><input type="checkbox" name="verified" value="yes"/> I verified that the correct payment was received.</label></p>{member?.member_type === "outsider" && <label>Member number<input name="member_number" defaultValue={member.member_number || ""} maxLength={50} placeholder="Enter member number before approval" aria-label={`Member number for ${member.full_name}`}/><small>Required when approving a Non Residence registration.</small></label>}<label>Review note / rejection reason<input name="note" maxLength={1000} aria-label={`Review note for ${member?.full_name}`}/></label><p style={{display:"flex",gap:10,flexWrap:"wrap"}}><button className="button" name="decision" value="approve" disabled={!payment.receipt_path && !receiptOptionalForTesting()}>Approve payment</button><button className="button secondary" name="decision" value="reject">Reject receipt</button></p></form></article>;
  }) : <p>No receipts awaiting verification.</p>}{(pending.count||0)>50 && <p>Showing the oldest 50 receipts. Review these to see the next pending receipts.</p>}</section>;
}
