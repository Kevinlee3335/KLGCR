// Membership months follow the paid-for period, independently of join/approval dates.
export function selectedMemberMonth(month:string|undefined,year:string|undefined,today:string) {
 const valid=month && /^(20\d{2})-(0[1-9]|1[0-2])$/.test(month) ? month : today.slice(0,7);
 return year && /^20\d{2}$/.test(year) ? year+valid.slice(4) : valid;
}
export function memberMonthLabel(month:string,short=false) {
 return new Date(month+"-01T00:00:00+08:00").toLocaleDateString("en-GB",{month:short?"short":"long",...(short?{}:{year:"numeric"}),timeZone:"Asia/Kuala_Lumpur"});
}
export function memberMonthUrl(month:string,context:{page?:number;q?:string;status?:string;id?:string;paymentPage?:number}={}) {
 const params=new URLSearchParams({month});
 if(context.q)params.set("q",context.q);
 if(context.status)params.set("status",context.status);
 if(context.page && context.page>1)params.set("page",String(context.page));
 if(context.id)params.set("id",context.id);
 if(context.paymentPage)params.set("paymentPage",String(context.paymentPage));
 return `/admin/members?${params}`;
}
