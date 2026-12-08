// @vitest-environment node
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {beforeEach,describe,expect,it,vi} from 'vitest';

const source=readFileSync('public/billing-mail/gateway.gs','utf8');
const sender='klgcr.noreply@gmail.com';
const key='gym_expiry_11111111-1111-4111-8111-111111111111';
let owner:string,properties:Map<string,string>,send:ReturnType<typeof vi.fn>,context:vm.Context;
let quota:number,lockAvailable:boolean,release:ReturnType<typeof vi.fn>,write:ReturnType<typeof vi.fn>;
let post:(payload:Record<string,unknown>)=>Record<string,unknown>;

function digest(values:{to:string;subject:string;text:string;html:string}){
 const framed=[values.to,values.subject,values.text,values.html].map(v=>Buffer.byteLength(v,'utf8')+':'+v).join('');
 return createHash('sha256').update(framed,'utf8').digest('hex');
}
function request(changes:Record<string,unknown>={}){
 const body={action:'gym-expiry-reminder-send',from:sender,key,to:'member@example.test',subject:'Gym membership expired – December 2026',
  text:'Dear Member,\n\nPlease renew or return your access card.\nKLGCR Administration',html:'<p>Dear Member,</p><p>Please renew or return your access card.</p>',...changes};
 return {...body,sha256:digest(body)};
}
const statusRequest=(payload:ReturnType<typeof request>)=>({action:'gym-expiry-reminder-status',from:sender,key:payload.key,to:payload.to,sha256:payload.sha256});

beforeEach(()=>{
 owner=sender;quota=100;lockAvailable=true;properties=new Map([['KLGCR_GMAIL_WEB_APP_SECRET','test-secret']]);send=vi.fn();release=vi.fn();
 write=vi.fn((k:string,v:string)=>properties.set(k,v));
 context=vm.createContext({
  Session:{getEffectiveUser:()=>({getEmail:()=>owner})},MailApp:{sendEmail:send,getRemainingDailyQuota:()=>quota},
  PropertiesService:{getScriptProperties:()=>({getProperty:(k:string)=>properties.get(k),setProperty:write})},
  LockService:{getScriptLock:()=>({tryLock:()=>lockAvailable,releaseLock:release})},
  Utilities:{DigestAlgorithm:{SHA_256:'SHA-256'},computeDigest:(_algorithm:string,value:string|Buffer)=>[...createHash('sha256').update(value).digest()],
   newBlob:(value:string,type?:string,name?:string)=>({html:value,type,name,getBytes:()=>[...Buffer.from(value,'utf8')]}),
   base64Decode:(s:string)=>Buffer.from(s,'base64')},
  ContentService:{MimeType:{JSON:'json'},createTextOutput:(value:string)=>({setMimeType:()=>value})},
 });
 vm.runInContext(source,context);
 post=payload=>JSON.parse(context.doPost({postData:{contents:JSON.stringify({secret:'test-secret',...payload})}}));
});

describe('keyed Gym expiry reminder gateway',()=>{
 it('advertises only the real noreply executor, with no message or property write',()=>{
  expect(post({action:'gym-expiry-reminder-capabilities'})).toEqual({ok:true,version:1,sender,capabilities:['gymExpiryReminder','idempotency','renewalQr']});
  owner='other@example.test';expect(post({action:'gym-expiry-reminder-capabilities'})).toMatchObject({ok:false,sender:owner});
  expect(send).not.toHaveBeenCalled();expect(write).not.toHaveBeenCalled();
 });
 it('sends the frozen text/HTML once without attachments or copies and confirms its exact hash',()=>{
  const payload=request();
  const first=post(payload);
  expect(first).toMatchObject({ok:true,status:'sent',key,sender,to:payload.to,sha256:payload.sha256,sentAt:expect.any(String)});
  expect(post(payload)).toEqual(first);expect(post(statusRequest(payload))).toEqual(first);
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0][0]).toEqual({to:payload.to,subject:payload.subject,body:payload.text,htmlBody:payload.html,name:'KLG Campus Residence',replyTo:'klgresidenceenquiry@gmail.com'});
  expect(write.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0]);
  expect([...properties.keys()].filter(k=>k!=='KLGCR_GMAIL_WEB_APP_SECRET')).toEqual(['gym_expiry_delivery_'+key]);
 });
 it('uses UTF-8 byte lengths for Unicode names, emoji and newline content',()=>{
  const payload=request({subject:'Gym membership – 十二月',text:'Dear José 李,\n\nRenew by 31 December. 🏋️\nKLGCR Administration',html:'<p>Dear José 李,</p><p>Renew by 31 December. 🏋️</p>'});
  expect(post(payload)).toMatchObject({status:'sent',sha256:payload.sha256});
  expect(send.mock.calls[0][0].body).toBe(payload.text);
  const wrong=createHash('sha256').update([payload.to,payload.subject,payload.text,payload.html].map(v=>v.length+':'+v).join(''),'utf8').digest('hex');
  expect(wrong).not.toBe(payload.sha256);
  expect(post({...payload,key:'gym_expiry_22222222-2222-4222-8222-222222222222',sha256:wrong}).status).toBe('rejected');
  expect(send).toHaveBeenCalledOnce();
 });
 it('pins recipient and complete content after a confirmed send',()=>{
  const payload=request();post(payload);
  for(const change of [{to:'changed@example.test'},{subject:'Changed title'},{text:payload.text+' changed'},{html:payload.html+'<p>Changed</p>'}]){
   expect(post(request(change)).status).toBe('rejected');
  }
  expect(post({...statusRequest(payload),to:'changed@example.test'}).status).toBe('rejected');
  expect(post({...statusRequest(payload),sha256:'a'.repeat(64)}).status).toBe('rejected');
  expect(send).toHaveBeenCalledOnce();
 });
 it('never sends again after MailApp throws or an existing started marker is found',()=>{
  const payload=request();send.mockImplementationOnce(()=>{throw Error('interrupted');});
  expect(post(payload).status).toBe('uncertain');
  expect(post(payload).status).toBe('uncertain');expect(post(statusRequest(payload)).status).toBe('uncertain');
  expect(send).toHaveBeenCalledOnce();
  expect(JSON.parse(properties.get('gym_expiry_delivery_'+key)!)).toMatchObject({status:'started',key,to:payload.to,sha256:payload.sha256});
  expect(post(request({text:'A changed body'})).status).toBe('rejected');
 });
 it('keeps an accepted send uncertain if its final receipt could not be saved',()=>{
  const payload=request();
  write.mockImplementation((k:string,v:string)=>{if(JSON.parse(v).status==='sent')throw Error('storage unavailable');properties.set(k,v);});
  expect(post(payload).status).toBe('uncertain');expect(post(payload).status).toBe('uncertain');
  expect(send).toHaveBeenCalledOnce();
 });
 it('does not invoke MailApp if the pre-send marker cannot be written',()=>{
  write.mockImplementation(()=>{throw Error('storage unavailable');});
  expect(()=>post(request())).toThrow('storage unavailable');
  expect(send).not.toHaveBeenCalled();expect(release).toHaveBeenCalledOnce();
 });
 it('reports an absent key without sending or creating a delivery record',()=>{
  const payload=request();expect(post(statusRequest(payload))).toEqual({ok:true,status:'missing',key,sender,to:payload.to,sha256:payload.sha256});
  expect(send).not.toHaveBeenCalled();expect(write).not.toHaveBeenCalled();
 });
 it('treats corrupt or incomplete stored receipts as uncertain without a resend',()=>{
  const payload=request(),property='gym_expiry_delivery_'+key;
  properties.set(property,'broken-json');expect(post(payload).status).toBe('uncertain');expect(post(statusRequest(payload)).status).toBe('uncertain');
  properties.set(property,JSON.stringify({status:'sent',ok:true,key,sender,to:payload.to,sha256:payload.sha256,sentAt:'invalid'}));
  expect(post(payload).status).toBe('uncertain');
  expect(send).not.toHaveBeenCalled();
 });
 it('waits for the shared gateway lock and does not consume a key when quota is exhausted',()=>{
  const payload=request();lockAvailable=false;
  expect(post(payload)).toEqual({ok:false,status:'busy',code:'gateway_busy',noSend:true,key,sender,to:payload.to,sha256:payload.sha256});
  expect(post(statusRequest(payload))).toEqual({ok:false,status:'busy',key});expect(write).not.toHaveBeenCalled();
  lockAvailable=true;quota=0;
  expect(post(payload)).toEqual({ok:false,status:'rejected',code:'quota_exceeded',noSend:true,key,sender,to:payload.to,sha256:payload.sha256});
  expect(write).not.toHaveBeenCalled();expect(send).not.toHaveBeenCalled();
  quota=1;expect(post(payload).status).toBe('sent');expect(send).toHaveBeenCalledOnce();
 });
 it('never labels unknown, invalid or earlier-started outcomes as safe to resend',()=>{
  const payload=request();
  expect(post({...payload,sha256:'a'.repeat(64)}).noSend).toBeUndefined();
  expect(post(request({subject:'Invalid\nSubject'})).noSend).toBeUndefined();
  send.mockImplementationOnce(()=>{throw Error('provider outcome unknown');});
  expect(post(payload).noSend).toBeUndefined();
  expect(post(payload).noSend).toBeUndefined();
  expect(post(statusRequest(payload)).noSend).toBeUndefined();
  expect(post(request({to:'changed@example.test'})).noSend).toBeUndefined();
  expect(send).toHaveBeenCalledOnce();
 });
 it('can append the isolated helper block without any legacy gateway globals or hash helper',()=>{
  const start=source.indexOf('// Renewal notices have no attachments.');
  const end=source.indexOf('function klgFlexInspectionAddress',start);
  const isolated=vm.createContext({MailApp:context.MailApp,PropertiesService:context.PropertiesService,
   LockService:context.LockService,Utilities:context.Utilities,ContentService:context.ContentService});
  vm.runInContext(source.slice(start,end),isolated);
  expect(isolated.klgReply).toBeUndefined();expect(isolated.klgComplianceSha).toBeUndefined();expect(isolated.KLG_BILLING_FROM).toBeUndefined();
  expect(JSON.parse(isolated.klgGymExpiryCapabilities(sender))).toEqual({ok:true,version:1,sender,capabilities:['gymExpiryReminder','idempotency','renewalQr']});
  const payload=request();
  expect(JSON.parse(isolated.klgGymExpiryReminder(payload,isolated.PropertiesService.getScriptProperties(),sender,false))).toMatchObject({status:'sent',sha256:payload.sha256});
  expect(send).toHaveBeenCalledOnce();
 });
 it('rejects malformed or injected message/recipient/key/hash data before any send',()=>{
  const payload=request();
  for(const change of [
   {from:'wrong@example.test'},{to:'one@example.test,two@example.test'},{to:'member@example.test\r\nBcc: other@example.test'},
   {to:' Member@example.test '},{to:'Member <member@example.test>'},{key:'receipt_11111111-1111-4111-8111-111111111111'},
   {key:'gym_expiry_not-a-uuid'},{subject:'Title\nBcc: other@example.test'},{subject:''},{text:''},{html:''},
   {html:'<script>alert(1)</script>'},{html:'<iframe src="https://example.test"></iframe>'},{sha256:'A'.repeat(64)},{sha256:'a'.repeat(64)},
  ])expect(post({...payload,...change}).status).toBe('rejected');
  for(const field of ['attachments','pdfBase64','fileName','inlineImages','cc','bcc'])expect(post({...payload,[field]:null}).status).toBe('rejected');
  owner='other@example.test';expect(post(payload).status).toBe('rejected');expect(post(statusRequest(payload)).status).toBe('rejected');
  expect(send).not.toHaveBeenCalled();expect(write).not.toHaveBeenCalled();
 });
 it('rejects bad authorization and never falls back to legacy send for an unknown Gym action',()=>{
  const payload=request();expect(post({...payload,secret:'wrong'}).status).toBe('rejected');
  expect(()=>post({...payload,action:'gym-expiry-reminder-unknown'})).toThrow('Invalid mail request');
  expect(send).not.toHaveBeenCalled();
 });
 it('leaves existing billing/finance capability contracts and unkeyed messages unchanged',()=>{
  expect(post({action:'billing-capabilities'})).toMatchObject({version:3,capabilities:['cc','billingPdf','idempotency']});
  expect(post({action:'finance-capabilities'})).toMatchObject({version:3,capabilities:['financePdf','customerInvoicePdf','idempotency']});
  expect(post({to:'resident@example.test',subject:'Existing update',text:'Existing message'})).toEqual({ok:true,sender});
  expect(send).toHaveBeenCalledOnce();
 });
});
