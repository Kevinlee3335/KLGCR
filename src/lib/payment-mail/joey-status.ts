export type JoeyStatus='awaiting'|'received'|'not_received'|'review';
export type JoeyFields={joey_enabled?:boolean;joey_bank_state?:JoeyStatus;joey_forward_state?:string;joey_reply_at?:string|null;joey_notice_state?:string};
export function joeyInitialFields(enabled:boolean,status:string,receivedAt:string,effectiveFrom:string):JoeyFields{
 return {joey_enabled:enabled&&(status==='pending_verification'||status==='needs_review')&&Date.parse(receivedAt)>=Date.parse(effectiveFrom)};
}
export function joeyCanVerify(item:JoeyFields){return !item.joey_enabled || item.joey_bank_state==='received'&&item.joey_forward_state==='sent';}
export function joeyStatusTone(item:JoeyFields):'success'|'danger'|'info'|'pending'{
 if(!item.joey_enabled)return 'pending';
 if(item.joey_bank_state==='received')return 'success';
 if(item.joey_bank_state==='not_received')return 'danger';
 return joeyStatusText(item)==='Awaiting Joey Confirmation'?'info':'pending';
}
export function joeyStatusText(item:JoeyFields){
 if(!item.joey_enabled)return null;
 if(item.joey_bank_state==='received')return 'Payment Received';
 if(item.joey_bank_state==='not_received')return 'Payment Not Received';
 if(item.joey_bank_state==='review')return 'Joey Reply Needs Review';
 if(item.joey_forward_state==='blocked')return 'Forward Blocked';
 if(item.joey_forward_state==='uncertain')return 'Forward Status Uncertain';
 return 'Awaiting Joey Confirmation';
}

