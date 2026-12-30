// @vitest-environment node
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createHash,randomUUID} from 'node:crypto';
import {PDFDocument} from 'pdf-lib';
import {expect,it,vi} from 'vitest';
const source=readFileSync('public/payment-mail/sync.gs','utf8')+'\n'+readFileSync('public/payment-mail/joey.gs','utf8');
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const headers=(entries:Record<string,string>)=>Object.entries(entries).map(([name,value])=>({name,value}));
function fixture(pdf:Buffer,htmlOnly=false){
 const content='Tenant paid RM450. Please see attached.';
 const original={id:'aa11',threadId:'bb11',payload:{mimeType:'multipart/mixed',headers:headers({From:'Tenant <tenant@example.com>',To:'klgresidenceenquiry@gmail.com',Subject:'Rental – December',Date:'Wed, 30 Dec 2026 09:00:00 +0800','Message-ID':'<tenant@example.com>'}),parts:[
  {partId:'0',mimeType:htmlOnly?'text/html':'text/plain',body:{data:Buffer.from(htmlOnly?'<p>'+content+'</p><script>alert(1)</script>':content).toString('base64url')}},
  {partId:'1',mimeType:'application/pdf',filename:'proof.pdf',body:{size:pdf.length,data:pdf.toString('base64url')}},
 ]}};
 const send=vi.fn(()=>({id:'cc11'}));
 const get=vi.fn((_user:string,id:string)=>id===original.id?original:{id:'cc11',threadId:'dd11',labelIds:['SENT'],payload:{headers:headers({From:'KLG Campus Residence <klgresidenceenquiry@gmail.com>',To:'account1@keanlenggroup.com','Message-ID':'<forward@example.com>'})}});
 const callbacks:Record<string,unknown>[]=[];
 const context=runInNewContext(source+'\n({paymentJoeyPrepared_,paymentJoeyRunJob_,paymentJoeyHtmlQuote_,paymentJoeyReplyText_})',{
  Utilities:{getUuid:randomUUID,base64Encode:(x:number[])=>Buffer.from(x).toString('base64'),base64EncodeWebSafe:(x:number[])=>Buffer.from(x).toString('base64url'),base64Decode:(x:string)=>[...Buffer.from(x,'base64')],DigestAlgorithm:{SHA_256:'sha256'},computeDigest:(_:string,x:number[])=>[...createHash('sha256').update(Buffer.from(x)).digest()],newBlob:(x:string|number[])=>{const b=typeof x==='string'?Buffer.from(x):Buffer.from(x);return {getBytes:()=>[...b],getDataAsString:()=>b.toString('utf8')};}},
  Gmail:{Users:{Messages:{send,get}}},
  UrlFetchApp:{fetch:(url:string,options?:{payload?:string})=>{if(url.includes('/joey')){callbacks.push(JSON.parse(options!.payload!));return {getResponseCode:()=>200,getContentText:()=>'{ "ok": true }'};}return {getResponseCode:()=>200,getContent:()=>[...pdf]};}},
 });
 const job={id:'11111111-1111-4111-8111-111111111111',gmailId:original.id,threadId:original.threadId,tenant:'tenant@example.com',recipient:'account1@keanlenggroup.com',kind:'forward',claim:'22222222-2222-4222-8222-222222222222',pdf:{url:'https://storage.example.com/proof.pdf',hash:sha(pdf),size:pdf.length,parts:[{id:'1',hash:sha(pdf),size:pdf.length}]}};
 return {job,context,send,callbacks,content};
}
it('forwards original tenant details and real proof in one MIME message to Joey only',async()=>{
 const doc=await PDFDocument.create();doc.addPage();const pdf=Buffer.from(await doc.save());
 const f=fixture(pdf);f.context.paymentJoeyRunJob_({url:'https://system.example/api/payment-mail/ingest',token:'fake'},f.job);
 expect(f.send).toHaveBeenCalledTimes(1);
 const call=f.send.mock.calls[0] as unknown as [{raw:string},string];
 const raw=Buffer.from(call[0].raw,'base64url').toString();
 expect(raw).toContain('To: account1@keanlenggroup.com');
 expect(raw).toContain('Content-Type: application/pdf; name="Payment Proof.pdf"');
 expect(raw).not.toContain('Cc:');
 const encodedText=raw.match(/Content-Type: text\/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]+?)\r\n--/)?.[1]||'';
 const decoded=Buffer.from(encodedText.replace(/\s/g,''),'base64').toString();
 expect(decoded).toContain('Please verify this payment against the bank records');
 expect(decoded).toContain('From: Tenant <tenant@example.com>');
 expect(decoded).toContain(f.content);
 expect(f.callbacks[0]).toMatchObject({op:'finish',state:'sent',gmailId:'cc11',threadId:'dd11'});
});
it('keeps HTML-only original text readable and does not forward a script, blocks wrong proof before send',async()=>{
 const d=await PDFDocument.create();d.addPage();const pdf=Buffer.from(await d.save());
 const f=fixture(pdf,true);
 const prepared=f.context.paymentJoeyPrepared_(f.job);
 expect(prepared.text).toContain(f.content);expect(prepared.html).not.toContain('<script>');
 f.job.pdf.parts[0].hash='0'.repeat(64);
 f.context.paymentJoeyRunJob_({url:'https://system.example/api/payment-mail/ingest',token:'fake'},f.job);
 expect(f.send).not.toHaveBeenCalled();expect(f.callbacks[0]).toMatchObject({state:'blocked'});
});
it('prepares a tenant-only same-thread notification without forwarding the internal Joey message',async()=>{
 const d=await PDFDocument.create();d.addPage();const f=fixture(Buffer.from(await d.save()));
 const result=f.context.paymentJoeyPrepared_({...f.job,kind:'notice',recipient:'tenant@example.com'});
 expect(result).toMatchObject({recipient:'tenant@example.com',threadId:'bb11',inReplyTo:'<tenant@example.com>'});
 expect(result.text).toContain('payment has not been received');expect(result.pdf).toBeUndefined();
});

it('accepts only the new HTML reply text, never the quoted prior email',async()=>{
 const doc=await PDFDocument.create();doc.addPage();const f=fixture(Buffer.from(await doc.save()));
 expect(f.context.paymentJoeyReplyText_({plain:'',html:'<p>Received</p><blockquote>Not Received</blockquote>'})).toBe('Received');
 expect(f.context.paymentJoeyReplyText_({plain:'',html:'<blockquote>Received</blockquote>'})).toBe('');
 expect(f.context.paymentJoeyReplyText_({plain:'',html:'<div class="gmail_quote">Received</div>'})).toBe('');
 expect(f.context.paymentJoeyReplyText_({plain:'Not Received',html:'Received'})).toBe('Not Received');
});
