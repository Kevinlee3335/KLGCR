import {PDFDocument} from 'pdf-lib';
import {createHash} from 'node:crypto';

export const JOEY_EMAIL='account1@keanlenggroup.com';
export const JOEY_REQUEST='Hi Joey,\n\nPlease verify this payment against the bank records and reply with "Received" or "Not Received".\n\nThank you.';
export const TENANT_NOT_RECEIVED='Dear Tenant,\n\nOur Accounts Department has checked and confirmed that the payment has not been received.\n\nKindly recheck your payment transaction and provide us with the updated payment proof.\n\nThank you.';

import type {JoeyStatus} from './joey-status';
/** Only a direct, standalone reply; never count quoted requests, signatures or auto-replies. */
export function parseJoeyReply(body:string):JoeyStatus {
 const stripped=body.replace(/\r\n?/g,'\n').trim();
 const lines=stripped.split('\n');
 const match=lines[0]?.trim().match(/^(received|not received)[.!]?$/i);
 if(!match)return 'review';
 const next=lines.slice(1).filter(line=>line.trim());
 // Quoted historical email is permitted only after a recognizable quote boundary.
 if(next.length&&!/^(?:>|On .+wrote:|From:|-----Original Message-----|--\s*$)/i.test(next[0].trim()))return 'review';
 return match[1].toLowerCase()==='received'?'received':'not_received';
}

/** Require the actual receiving Gmail authentication result, not a quoted or relayed header.
 * Joey's historical mail also uses a signing relay without a DMARC result.
 * That narrowly pinned route is allowed only when both DKIM and exact envelope SPF pass.
 * Never accept explicit DMARC failure, unaligned SPF, or SPF alone.
 */
export function authenticatedJoey(sender:string,auth:string,autoSubmitted:string){
 const email=(sender.trim().match(/^[^<>]*<([^<>]+)>$/)?.[1]||sender).trim().toLowerCase();
 if(email!==JOEY_EMAIL||(autoSubmitted&&autoSubmitted.toLowerCase()!=='no')||!/^mx\.google\.com\s*;/i.test(auth.trim()))return false;
 const methods=auth.split(';').slice(1).map(part=>part.trim());
 const dmarc=methods.filter(part=>/^dmarc=/i.test(part));
 if(dmarc.length)return dmarc.length===1 && /^dmarc=pass\b/i.test(dmarc[0]) && /(?:^|\s)header\.from=keanlenggroup\.com(?:\s|$)/i.test(dmarc[0]);
 const spf=methods.some(part=>/^spf=pass\b/i.test(part)&&/(?:^|\s)smtp\.mailfrom=account1@keanlenggroup\.com(?:\s|$)/i.test(part));
 const dkim=methods.some(part=>/^dkim=pass\b/i.test(part)&&/(?:^|\s)header\.i=@(?:keanlenggroup\.com|cpanelfilter\.mschosting\.com)(?:\s|$)/i.test(part));
 return spf&&dkim;
}
export type ArchivedProof={bytes:Buffer;mime:string;hash:string};
export async function paymentForwardPdf(proofs:ArchivedProof[]){
 if(!proofs.length||proofs.length>100)throw Error('Missing saved Payment Proof');
 let size=0; const pdf=await PDFDocument.create();
 for(const item of proofs){
   size+=item.bytes.length;
   if(size>10*1024*1024||createHash('sha256').update(item.bytes).digest('hex')!==item.hash)throw Error('Payment proof hash or size mismatch');
   if(item.mime==='application/pdf'){
     const original=await PDFDocument.load(item.bytes,{ignoreEncryption:false});
     if(!original.getPageCount())throw Error('Empty PDF');
     if(proofs.length===1)return item.bytes; // unchanged original PDF
     for(const page of await pdf.copyPages(original,original.getPageIndices()))pdf.addPage(page);
   }else if(item.mime==='image/jpeg'||item.mime==='image/png'){
     const image=item.mime==='image/jpeg'?await pdf.embedJpg(item.bytes):await pdf.embedPng(item.bytes);
     const page=pdf.addPage([595.28,841.89]);
     const scale=Math.min(555.28/image.width,801.89/image.height);
     page.drawImage(image,{x:(595.28-image.width*scale)/2,y:(841.89-image.height*scale)/2,width:image.width*scale,height:image.height*scale});
   }else throw Error('Unsupported proof');
 }
 const bytes=Buffer.from(await pdf.save());
 if(bytes.length>10*1024*1024||!pdf.getPageCount())throw Error('Payment proof PDF invalid');
 await PDFDocument.load(bytes);
 return bytes;
}
