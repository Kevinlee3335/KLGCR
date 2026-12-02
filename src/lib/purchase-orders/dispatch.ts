import {createAdminClient} from '@/lib/supabase/admin';
import {sendTransactionalEmail} from '@/lib/email';
import {gmailGateway} from '@/lib/billing-mail';
import {archivedPurchaseOrderPdf} from './archive';
import {signatureSchema} from './signature';
import type {PurchaseOrder} from './schema';
import {sendPushNotifications} from '@/lib/push';
import {createHash} from 'node:crypto';
import {publicLinkOrigin} from '@/lib/app-origin';

// Claim once. Failed/uncertain sends require review, preventing duplicate purchase emails.
export async function dispatchApprovedPurchase(orderId:string,revision:number,origin:string){
 const db=createAdminClient();
 const blocked=async(message:string)=>{
  const saved=await db.from('inventory_po_dispatch').update({error:message}).eq('order_id',orderId).eq('revision',revision).eq('status','pending');
  if(saved.error)console.error('Unable to record PO delivery error',orderId,revision,saved.error.code);
  throw new Error(message);
 };
 const current=await db.from('inventory_purchase_orders').select('*').eq('id',orderId).single();
 if(current.error)return blocked('Email pending: the delivery service could not read the approved PO.');
 if(!current.data?.approved_at||current.data.revision!==revision)return;
 const queued=await db.from('inventory_po_dispatch').select('*').eq('order_id',orderId).eq('revision',revision).eq('status','pending').maybeSingle();
 if(queued.error)return blocked('Email pending: unable to read the PO delivery queue.');
 if(!queued.data)return;
 const event=queued.data;
 const route=await db.from('inventory_procurement_routes').select('recipient,recipient_ids,channel').eq('inventory_group',event.inventory_group).eq('confirmed',true).maybeSingle();
 if(route.error)return blocked('Email pending: unable to read the confirmed purchasing destination.');
 if(!route.data)return;
 const destination=route.data;
 if(destination.recipient!==event.recipient || JSON.stringify(destination.recipient_ids)!==JSON.stringify(event.recipient_ids))return;
 // A destination must be explicitly confirmed; personal emails are never inferred.
 if(destination.channel==='email'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destination.recipient))return;
 const building=event.inventory_group==='building';
 const office=event.inventory_group==='office';
 if(office&&(destination.channel!=='email'||destination.recipient!=='khet_loong@yahoo.com'||current.data.approved_by_user!=='1767d3e4-c907-45fe-8ed0-e433c0d0dca7'||!signatureSchema.safeParse(current.data.approved_signature).success))return;
 if(building||office){
  if(building&&(destination.channel!=='email'||destination.recipient!=='purchasing@keanlenggroup.com'||current.data.approved_by_user!=='eeab5f04-30c3-42bd-a095-58e56c814358'||!signatureSchema.safeParse(current.data.approved_signature).success))return;
  try{
   // The legacy Building PO endpoint forces billing CC recipients. Use the
   // already deployed PDF endpoint that sends only to the confirmed recipient.
   const check=await gmailGateway({action:building?'finance-capabilities':'po-capabilities'});
   if(office&&!check.capabilities?.includes('officePoPdf'))throw Error();
   const required=building?['financePdf','idempotency']:['poPdf','cc','idempotency'];
   if(check.ok!==true||check.sender!=='klgcr.noreply@gmail.com'||!required.every(c=>check.capabilities?.includes(c)))throw Error();
  }catch{
   await db.from('inventory_po_dispatch').update({error:'Gmail PO gateway not connected. Update the existing Apps Script deployment.'}).eq('order_id',orderId).eq('revision',revision).eq('status','pending');
   return;
  }
 }
 const claim=await db.from('inventory_po_dispatch').update({status:'sending'}).eq('order_id',orderId).eq('revision',revision).eq('status','pending').select('*').maybeSingle();
 if(claim.error||!claim.data)return;
 const order=current.data;
 let sent=false,error:string|null=null;
 try{
  if(destination.channel==='notification'){
   const recipientIds=[...new Set<string>(destination.recipient_ids||[])];
   if(!recipientIds.length)throw Error('No confirmed notification accounts');
   const profile=await db.from('profiles').select('id').in('id',recipientIds).eq('is_active',true).is('deleted_at',null);
   if(profile.error||profile.data?.length!==recipientIds.length)throw Error('Confirmed notification account is unavailable');
   const title='Cleaner supplies approved',body=`${order.po_no} was approved by ${order.approved_by}.`,href=`/admin/inventory/purchase-orders?po=${orderId}`;
   const notification=await db.from('app_notifications').insert(recipientIds.map(recipient_id=>({recipient_id,type:'po_approved',title,body,href,entity_id:orderId})));
   if(notification.error)throw Error('Unable to create notification');
   sent=true;
   await sendPushNotifications({recipientIds,title,body,href}).catch(()=>{});
  }else if(building||office){
   const bytes=await archivedPurchaseOrderPdf(order as PurchaseOrder);
   // The shared PDF gateway accepts invoice_UUID keys. Namespace the hash by
   // PO and revision so different revisions never reuse another document's key.
   const digest=createHash('sha256').update(`klgcr:purchase-order:${orderId}:revision:${revision}:no-cc`).digest('hex');
   const pdfKey=`invoice_${digest.slice(0,8)}-${digest.slice(8,12)}-${digest.slice(12,16)}-${digest.slice(16,20)}-${digest.slice(20,32)}`;
   const key=building?pdfKey:`po_${orderId}_r${revision}`,cc:string[]=[];
   const recipient=office?'khet_loong@yahoo.com':'purchasing@keanlenggroup.com';
   const result=await gmailGateway({action:building?'finance-send':'po-send',key,from:'klgcr.noreply@gmail.com',to:recipient,cc,subject:office?`Purchase Order ${order.po_no} – Office Supplies | K HOTEL SDN BHD`:`Approved Purchase Order ${order.po_no} — KLGCR`,text:office?`Dear Supplier,\n\nPlease find attached our approved Purchase Order ${order.po_no} for office supplies for K HOTEL SDN BHD (KLG Campus Residence).\n\nKindly confirm receipt of this order and advise on item availability and the expected delivery date. If any items are unavailable, please inform us before making any substitutions.\n\nDelivery location: KLG Campus Residence.\n\nThank you.\n\nBest regards,\nManagement Office\nK HOTEL SDN BHD\nKLG Campus Residence`:`Building Material Purchase Order: ${order.po_no}\nApproved by: ${order.approved_by}\n\nThe attached PDF includes James's E-signature.\n\nKLG Campus Residence Management`,pdfBase64:Buffer.from(bytes).toString('base64'),fileName:`${order.po_no}-approved.pdf`},20000);
   sent=result.ok===true&&result.status==='sent'&&result.key===key&&result.sender==='klgcr.noreply@gmail.com'&&result.to===recipient&&JSON.stringify(result.cc??[])===JSON.stringify(cc)&&!result.bcc?.length&&Number.isFinite(Date.parse(result.sentAt));
   error=sent?null:'PO delivery requires review before retrying.';
  }else{
   const result=await sendTransactionalEmail(destination.recipient,{
    subject:`Approved Purchase Order ${order.po_no} — KLGCR`,
    text:`Purchase Order: ${order.po_no}\nApproved by: ${order.approved_by}\n\n${order.items.map((i:{code:string;description:string;quantity:number;unit:string})=>`${i.code} — ${i.description}: ${i.quantity} ${i.unit}`).join('\n')}\n\nApproved PDF (KLGCR sign-in required): ${publicLinkOrigin(origin)}/api/purchase-orders/${orderId}/pdf`,
   },{timeoutMs:15000});
   sent=result.sent;error=result.sent?null:result.reason;
  }
 }catch{error='Delivery requires review';}
 const update=await db.from('inventory_po_dispatch').update({status:sent?'sent':'failed',sent_at:sent?new Date().toISOString():null,error}).eq('order_id',orderId).eq('revision',revision).eq('status','sending');
 if(update.error)console.error('Purchase delivery status needs review',orderId,revision);
}

// Retry only pending, never failed/uncertain sends. The gateway also deduplicates by PO revision.
export async function dispatchPendingPurchases(origin:string){
 const db=createAdminClient();
 const {data,error}=await db.from('inventory_po_dispatch').select('order_id,revision').in('inventory_group',['building','office']).eq('status','pending').order('created_at').limit(5);
 if(error)throw Error('Unable to read pending purchase mail');
 for(const event of data||[])await dispatchApprovedPurchase(event.order_id,event.revision,origin);
}
