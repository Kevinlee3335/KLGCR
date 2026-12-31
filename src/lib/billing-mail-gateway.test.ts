// @vitest-environment node
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {PDFDocument} from 'pdf-lib';
import {beforeEach,it,expect,vi} from 'vitest';
const source=readFileSync('public/billing-mail/gateway.gs','utf8');
let context:vm.Context;
let owner:string,properties:Map<string,string>,send:ReturnType<typeof vi.fn>,post:(data:unknown)=>Record<string,unknown>;
beforeEach(()=>{
 owner='klgcr.noreply@gmail.com';properties=new Map([['KLGCR_GMAIL_WEB_APP_SECRET','test-secret']]);send=vi.fn();
 context=vm.createContext({Session:{getEffectiveUser:()=>({getEmail:()=>owner})},MailApp:{sendEmail:send,getRemainingDailyQuota:()=>100},PropertiesService:{getScriptProperties:()=>({getProperty:(k:string)=>properties.get(k),setProperty:(k:string,v:string)=>properties.set(k,v)})},LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})},Utilities:{DigestAlgorithm:{SHA_256:'SHA-256'},computeDigest:(_algorithm:string,value:string|Buffer)=>[...createHash('sha256').update(value).digest()],base64Decode:(s:string)=>Buffer.from(s,'base64'),newBlob:(html:string,type:string,name:string)=>({html,type,name})},ContentService:{MimeType:{JSON:'json'},createTextOutput:(value:string)=>({setMimeType:()=>value})}});vm.runInContext(source,context);post=data=>JSON.parse(context.doPost({postData:{contents:JSON.stringify({secret:'test-secret',...(data as object)})}}));
});
const payload={action:'billing-send',key:'11111111-1111-4111-8111-111111111111',from:'klgcr.noreply@gmail.com',to:'account1@keanlenggroup.com',cc:['klgcr.kevin@gmail.com','klgcr.fikri@gmail.com'],subject:'Approved rental',text:'Approved by James',pdfBase64:Buffer.from('%PDF-1.7 signed original invoice').toString('base64'),sha256:createHash('sha256').update('%PDF-1.7 signed original invoice').digest('hex'),fileName:'KLGCR-rental-2026-12-approved.pdf'};
it('checks real executor identity and CC capability without sending',()=>{expect(post({action:'billing-capabilities'})).toMatchObject({ok:true,sender:'klgcr.noreply@gmail.com'});expect(send).not.toHaveBeenCalled();owner='other@gmail.com';expect(post({action:'billing-capabilities'}).ok).toBe(false)});
it('sends exact To and CC from the actual noreply account and attaches the original document',()=>{expect(post(payload)).toMatchObject({ok:true,status:'sent',sender:payload.from,to:payload.to,cc:payload.cc});expect(send).toHaveBeenCalledOnce();expect(send.mock.calls[0][0]).toMatchObject({to:payload.to,cc:payload.cc.join(','),attachments:[{type:'application/pdf',name:payload.fileName,html:Buffer.from(payload.pdfBase64,'base64')}]})});
it('deduplicates repeated approval/retry by delivery key',()=>{const first=post(payload);expect(post(payload)).toEqual(first);expect(send).toHaveBeenCalledOnce()});
it('rejects different senders, recipients and CC without delivery',()=>{owner='other@gmail.com';expect(post(payload).status).toBe('rejected');owner=payload.from;expect(post({...payload,cc:[]}).status).toBe('rejected');expect(post({...payload,to:'other@example.com'}).status).toBe('rejected');expect(send).not.toHaveBeenCalled()});
it('does not blindly retry a send whose outcome is uncertain',()=>{send.mockImplementation(()=>{throw Error('interrupted')});expect(post(payload).status).toBe('uncertain');expect(post(payload).status).toBe('uncertain');expect(send).toHaveBeenCalledOnce()});
it('rejects missing/wrong gateway authorization',()=>{expect(post({...payload,secret:'wrong'}).status).toBe('rejected');expect(send).not.toHaveBeenCalled()});
it('preserves old transactional mail requests',()=>{expect(post({to:'resident@example.test',subject:'Update',text:'Details',html:'<p>Details</p>'}).ok).toBe(true);expect(send.mock.calls[0][0]).toMatchObject({to:'resident@example.test',htmlBody:'<p>Details</p>'})});

it('accepts the existing constant without requiring a Script Property',()=>{properties.delete('KLGCR_GMAIL_WEB_APP_SECRET');context.WEBSITE_EMAIL_SECRET='test-secret';expect(post({action:'billing-capabilities'})).toMatchObject({ok:true,sender:'klgcr.noreply@gmail.com'});expect(send).not.toHaveBeenCalled()});

const poPayload={action:'po-send',key:'po_11111111-1111-4111-8111-111111111111_r1',from:payload.from,to:'purchasing@keanlenggroup.com',cc:payload.cc,subject:'Approved PO',text:'James approved',pdfBase64:Buffer.from('%PDF-1.7 signed document').toString('base64'),fileName:'PO-approved.pdf'};
it('sends signed Building Material PDF with exact purchasing To and both CC, once per revision',()=>{
 expect(post({action:'po-capabilities'})).toMatchObject({ok:true,capabilities:['poPdf','officePoPdf','cc','idempotency']});expect(send).not.toHaveBeenCalled();
 const first=post(poPayload);expect(first).toMatchObject({status:'sent',to:poPayload.to,cc:payload.cc,sender:payload.from});expect(post(poPayload)).toEqual(first);expect(send).toHaveBeenCalledOnce();expect(send.mock.calls[0][0]).toMatchObject({to:poPayload.to,cc:payload.cc.join(','),attachments:[{type:'application/pdf',name:'PO-approved.pdf'}]});
});
it('blocks PO sends with wrong sender, destinations, missing CC or invalid attachment',()=>{
 for(const change of [{from:'other@gmail.com'},{to:payload.to},{cc:[]},{pdfBase64:'invalid'}])expect(post({...poPayload,...change}).status).toBe('rejected');expect(send).not.toHaveBeenCalled();
});
it('does not resend PO when Gmail result is uncertain',()=>{send.mockImplementation(()=>{throw Error('interrupted')});expect(post(poPayload).status).toBe('uncertain');expect(post(poPayload).status).toBe('uncertain');expect(send).toHaveBeenCalledOnce()});
const financePayload={action:'finance-send',key:'receipt_11111111-1111-4111-8111-111111111111',from:payload.from,to:'company@example.com',subject:'Official receipt',text:'Payment received',pdfBase64:Buffer.from('%PDF-1.7 receipt').toString('base64'),fileName:'KLGCR-260001.pdf'};
it('sends a company receipt PDF from noreply once and preserves bank-transfer HTML',()=>{expect(post({...financePayload,html:'<p>Approved</p>'})).toMatchObject({ok:true,status:'sent',to:financePayload.to,sender:payload.from});post(financePayload);expect(send).toHaveBeenCalledOnce();expect(send.mock.calls[0][0]).toMatchObject({to:financePayload.to,htmlBody:'<p>Approved</p>',attachments:[{type:'application/pdf'}]});});
it('blocks finance recipient header injection and wrong sender',()=>{expect(post({...financePayload,to:'one@example.com,two@example.com'}).status).toBe('rejected');owner='wrong@gmail.com';expect(post(financePayload).status).toBe('rejected');expect(send).not.toHaveBeenCalled();});

it('sends Office supplier PDF once and does not copy Building recipients',()=>{
 const office={...poPayload,to:'khet_loong@yahoo.com',cc:[],subject:'Purchase Order PO-1 – Office Supplies | K HOTEL SDN BHD',text:'Dear Supplier, K HOTEL SDN BHD'};
 const receipt=post(office);expect(receipt).toMatchObject({status:'sent',to:office.to,cc:[]});expect(post(office)).toEqual(receipt);expect(send).toHaveBeenCalledOnce();expect(send.mock.calls[0][0]).toMatchObject({to:office.to,cc:'',attachments:[{type:'application/pdf'}]});
});

it('supports a confirmed customer invoice PDF with an independent idempotency key', () => {
  const invoice = {...financePayload, key:'invoice_11111111-1111-4111-8111-111111111111', subject:'Customer invoices', fileName:'KLGCR-company-Invoices.pdf'};
  expect(post({action:'finance-capabilities'})).toMatchObject({capabilities: expect.arrayContaining(['customerInvoicePdf'])});
  const receipt = post(invoice);
  expect(receipt).toMatchObject({status:'sent', sender:payload.from, key:invoice.key, to:invoice.to});
  expect(post(invoice)).toEqual(receipt);
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0][0]).toMatchObject({to: invoice.to, attachments:[{type:'application/pdf', name:invoice.fileName}]});
});

const compliancePdf = Buffer.from('%PDF-1.7 original supplier document');
function compliancePayload(kind: 'quotation' | 'invoice', to = 'supplier@example.com') {
  const sha256 = createHash('sha256').update(compliancePdf).digest('hex');
  const key = 'compliance_' + createHash('sha256').update([kind, to, sha256].join('\n')).digest('hex');
  return {
    action: 'compliance-send', key, kind, from: payload.from, to,
    cc: kind === 'invoice' ? [payload.to] : [],
    subject: 'Approved supplier document', text: 'Approved by James.',
    fileName: 'Supplier document.pdf', pdfBase64: compliancePdf.toString('base64'), sha256,
  };
}

it.each(['quotation', 'invoice'] as const)('sends the approved supplier %s PDF once and uses the required CC only', kind => {
  const request = compliancePayload(kind);
  expect(post({ action: 'compliance-capabilities' })).toMatchObject({
    ok: true, invoiceCc: payload.to, capabilities: ['compliancePdf', 'invoiceCc', 'idempotency'],
  });
  expect(send).not.toHaveBeenCalled();
  const receipt = post(request);
  expect(receipt).toMatchObject({ status: 'sent', key: request.key, to: request.to, cc: request.cc, sha256: request.sha256 });
  expect(post(request)).toEqual(receipt);
  expect(send).toHaveBeenCalledOnce();
  const sent = send.mock.calls[0][0];
  expect(sent).toMatchObject({ to: request.to, attachments: [{ type: 'application/pdf', html: compliancePdf }] });
  expect(sent.cc).toBe(kind === 'invoice' ? payload.to : undefined);
});

it('rejects invalid recipients, CC, type and PDF hashes before supplier delivery', () => {
  const request = compliancePayload('invoice');
  for (const change of [
    { cc: [] }, { kind: 'service_report' }, { to: 'sup@example.com,other@example.com' },
    { key: 'compliance_' + 'a'.repeat(64) }, { pdfBase64: Buffer.from('%PDF-1.7 altered').toString('base64') },
  ]) expect(post({ ...request, ...change }).status).toBe('rejected');
  expect(post(compliancePayload('invoice', 'noreply@supplier.example.com')).status).toBe('rejected');
  expect(post(compliancePayload('invoice', 'project@keanlenggroup.com')).status).toBe('rejected');
  expect(send).not.toHaveBeenCalled();
});

it('does not retry the same supplier message when an earlier send may have succeeded', () => {
  const request = compliancePayload('invoice');
  send.mockImplementation(() => { throw Error('interrupted'); });
  expect(post(request)).toMatchObject({ status: 'uncertain', key: request.key });
  expect(post(request)).toMatchObject({ status: 'uncertain', key: request.key });
  expect(send).toHaveBeenCalledOnce();
});

const flexDoc = await PDFDocument.create();
for (let i = 0; i < 3; i++) flexDoc.addPage().drawText(`Flex fixture report ${i + 1}`);
const flexBytes = Buffer.from(await flexDoc.save());
const flexInspectionPayload = {
  action: 'flex-inspection-send',
  contract: 2,
  key: 'flex-inspection_2026-11',
  from: payload.from,
  to: 'newsletter.fixture@flex.com',
  cc: ['facilities.fixture@flex.com', 'safety.fixture@flex.com'],
  subject: 'Flex monthly fire safety inspection - 2026-11',
  text: 'Attached is the monthly Flex inspection PDF verified by Kevin and Fikri.',
  pdfBase64: flexBytes.toString('base64'),
  sha256: createHash('sha256').update(flexBytes).digest('hex'),
  fileName: 'Flex-Fire-Safety-Inspection-2026-11.pdf',
};

it('advertises the Flex PDF capability without sending and confirms the actual sender', () => {
  const cap = { action: 'flex-inspection-capabilities', contract: 2 };
  expect(post(cap)).toEqual({
    ok: true, sender: payload.from, contract: 2,
    capabilities: ['combinedPdf', 'cc', 'idempotency', 'sha256', 'status'],
  });
  owner = 'other@gmail.com';
  expect(post(cap)).toMatchObject({ ok: false, sender: owner });
  expect(send).not.toHaveBeenCalled();
});

it('sends one PDF to the supplied Flex To and CC once per inspection month', () => {
  const receipt = post(flexInspectionPayload);
  expect(receipt).toEqual({
    ok: true, status: 'sent', key: flexInspectionPayload.key, sender: payload.from,
    to: flexInspectionPayload.to, cc: flexInspectionPayload.cc, sha256: flexInspectionPayload.sha256, sentAt: expect.any(String),
  });
  expect(post(flexInspectionPayload)).toEqual(receipt);
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0][0]).toMatchObject({
    to: flexInspectionPayload.to, cc: flexInspectionPayload.cc.join(','),
    attachments: [{
      type: 'application/pdf', name: flexInspectionPayload.fileName,
      html: Buffer.from(flexInspectionPayload.pdfBase64, 'base64'),
    }],
  });
});

it('rejects invalid Flex destinations and malformed delivery data', () => {
  for (const change of [
    { from: 'other@gmail.com' }, { to: 'wrong@example.com' }, { to: 'newsletter.fixture@flex.com.evil.test' },
    { to: 'newsletter.fixture@flex.com\n' }, { to: 'Newsletter <newsletter.fixture@flex.com>' },
    { cc: [] }, { cc: [flexInspectionPayload.to.toUpperCase(), flexInspectionPayload.cc[1]] },
    { cc: [flexInspectionPayload.cc[0], flexInspectionPayload.cc[0].toUpperCase()] },
    { cc: [flexInspectionPayload.cc[0], 'wrong@example.com'] }, { key: 'flex-inspection_2026-13' },
    { key: 'finance_2026-11' }, { pdfBase64: 'not a pdf' }, { subject: 'New\nBcc: other@example.com' },
    { text: '' }, { html: 1 }, { contract: 1 }, { sha256: '0'.repeat(64) }, { fileName: 'other.pdf' },
    { bcc: 'other@example.test' }, { subject: 'different subject' },
  ]) expect(post({ ...flexInspectionPayload, ...change }).status).toBe('rejected');
  expect(send).not.toHaveBeenCalled();
});

it('does not risk a second Flex email if the first send may have succeeded', () => {
  send.mockImplementation(() => { throw Error('interrupted'); });
  const receipt = post(flexInspectionPayload);
  expect(receipt).toMatchObject({
    status: 'uncertain', key: flexInspectionPayload.key,
  });
  expect(post(flexInspectionPayload)).toEqual(receipt);
  expect(send).toHaveBeenCalledOnce();
});

it('pins Flex recipients after a send is started, whether or not Gmail confirms it', () => {
  send.mockImplementationOnce(() => { throw Error('interrupted'); });
  expect(post(flexInspectionPayload).status).toBe('uncertain');
  expect(post({ ...flexInspectionPayload, to: 'alternate.fixture@flex.com' }).status).toBe('rejected');
  expect(post({ ...flexInspectionPayload, cc: [...flexInspectionPayload.cc].reverse() }).status).toBe('rejected');
  expect(send).toHaveBeenCalledOnce();

  const nextMonth = { ...flexInspectionPayload, key: 'flex-inspection_2027-01', subject: 'Flex monthly fire safety inspection - 2027-01', fileName: 'Flex-Fire-Safety-Inspection-2027-01.pdf' };
  expect(post(nextMonth).status).toBe('sent');
  expect(post({ ...nextMonth, cc: [...nextMonth.cc].reverse() }).status).toBe('rejected');
  expect(send).toHaveBeenCalledTimes(2);
});

it('checks Flex status without sending, returns matching saved hash, and blocks the manually sent December key', () => {
  const { contract, key, from, to, cc } = flexInspectionPayload;
  const request = { action: 'flex-inspection-status', contract, key, from, to, cc };
  expect(post(request)).toMatchObject({ ok: true, status: 'missing', key, sender: from, to, cc });
  expect(send).not.toHaveBeenCalled();
  const receipt = post(flexInspectionPayload);
  expect(post(request)).toEqual(receipt);
  expect(send).toHaveBeenCalledOnce();
  const december = { ...flexInspectionPayload, key: 'flex-inspection_2026-12', subject: 'Flex monthly fire safety inspection - 2026-12', fileName: 'Flex-Fire-Safety-Inspection-2026-12.pdf' };
  expect(post(december).status).toBe('rejected');
  expect(post({ ...request, key: december.key }).status).toBe('rejected');
  expect(send).toHaveBeenCalledOnce();
});

it('refuses old unversioned clients and legacy uncertain records, and never sends a changed attachment', () => {
  expect(post({ action: 'flex-inspection-capabilities' }).ok).toBe(false);
  properties.set(flexInspectionPayload.key, JSON.stringify({ status: 'started', to: flexInspectionPayload.to, cc: flexInspectionPayload.cc }));
  expect(post(flexInspectionPayload).status).toBe('uncertain');
  expect(send).not.toHaveBeenCalled();
  properties.delete(flexInspectionPayload.key);
  expect(post(flexInspectionPayload).status).toBe('sent');
  const changed = Buffer.from(flexBytes);
  changed[20] ^= 1;
  expect(post({ ...flexInspectionPayload, pdfBase64: changed.toString('base64'), sha256: createHash('sha256').update(changed).digest('hex') }).status).toBe('rejected');
  expect(send).toHaveBeenCalledOnce();
});

it('rejects a truncated PDF even if its hash matches, and checks status after an interrupted send', () => {
  const truncated = Buffer.from('%PDF-1.7 ' + 'x'.repeat(500));
  expect(post({ ...flexInspectionPayload, pdfBase64: truncated.toString('base64'), sha256: createHash('sha256').update(truncated).digest('hex') }).status).toBe('rejected');
  expect(send).not.toHaveBeenCalled();
  send.mockImplementationOnce(() => { throw Error('interrupted'); });
  expect(post(flexInspectionPayload).status).toBe('uncertain');
  const { contract, key, from, to, cc } = flexInspectionPayload;
  expect(post({ action: 'flex-inspection-status', contract, key, from, to, cc })).toMatchObject({ status: 'uncertain', sha256: flexInspectionPayload.sha256 });
  expect(send).toHaveBeenCalledOnce();
});

const gymPaymentFiles=['%PDF-1.7 approved monthly list','%PDF-1.7 embedded original receipts and uploaded proofs'].map((pdf,index)=>({
 fileName:index?'KLGCR-Payment-Supporting-Documents-2026-11.pdf':'Monthly-Payment-List-2026-11.pdf',
 pdfBase64:Buffer.from(pdf).toString('base64'),sha256:createHash('sha256').update(pdf).digest('hex'),
}));
const gymPaymentsPayload={action:'gym-payments-send',key:'membership_11111111-1111-4111-8111-111111111111',from:payload.from,to:payload.to,
 subject:'Approved: Monthly Payment List - 2026-11',text:'Dear Joey, both PDFs are attached.',attachments:gymPaymentFiles};
it('advertises direct-view gym payment evidence support only for the actual noreply sender',()=>{
 expect(post({action:'gym-payments-capabilities'})).toEqual({ok:true,sender:payload.from,capabilities:['paymentEvidencePdfs','idempotency']});
 owner='other@gmail.com';expect(post({action:'gym-payments-capabilities'})).toMatchObject({ok:false,sender:owner});
 expect(send).not.toHaveBeenCalled();
});
it('attaches both actual monthly PDFs to Joey with confirmed hashes and deduplicates identical retries',()=>{
 const request={...gymPaymentsPayload,html:'<p>Both PDFs attached.</p>'};
 const receipt=post(request);
 expect(receipt).toMatchObject({ok:true,status:'sent',key:request.key,sender:payload.from,to:payload.to,attachmentHashes:gymPaymentFiles.map(file=>file.sha256)});
 expect(post(request)).toEqual(receipt);expect(send).toHaveBeenCalledOnce();
 expect(send.mock.calls[0][0]).toMatchObject({to:payload.to,htmlBody:request.html,replyTo:'klgresidenceenquiry@gmail.com',attachments:gymPaymentFiles.map(file=>({type:'application/pdf',name:file.fileName,html:Buffer.from(file.pdfBase64,'base64')}))});
 expect(send.mock.calls[0][0].cc).toBeUndefined();
});
it('rejects wrong gym recipient, sender, attachment count, names, hashes and malformed PDF input before delivery',()=>{
 const corrupt=[{...gymPaymentFiles[0],pdfBase64:Buffer.from('%PDF-1.7 changed').toString('base64')},gymPaymentFiles[1]];
 for(const change of [
  {to:'other@example.com'},{from:'other@gmail.com'},{key:'membership_not-a-uuid'},{key:'receipt_11111111-1111-4111-8111-111111111111'},
  {cc:['other@example.com']},{bcc:'other@example.com'},{subject:'Report\nBcc: other@example.com'},{text:''},{html:1},
  {attachments:[]},{attachments:[gymPaymentFiles[0]]},{attachments:[...gymPaymentFiles,gymPaymentFiles[0]]},{attachments:corrupt},
  {attachments:[gymPaymentFiles[0],{...gymPaymentFiles[1],fileName:'../proof.pdf'}]},
  {attachments:[gymPaymentFiles[0],{...gymPaymentFiles[1],fileName:gymPaymentFiles[0].fileName}]},
  {attachments:[gymPaymentFiles[0],{...gymPaymentFiles[1],sha256:'A'.repeat(64)}]},
  {attachments:[gymPaymentFiles[0],{...gymPaymentFiles[1],pdfBase64:'not-pdf'}]},
  {attachments:[gymPaymentFiles[0],{...gymPaymentFiles[0],fileName:'duplicate-content.pdf'}]},
 ])expect(post({...gymPaymentsPayload,...change}).status).toBe('rejected');
 owner='other@gmail.com';expect(post(gymPaymentsPayload).status).toBe('rejected');
 expect(send).not.toHaveBeenCalled();
});
it('rejects an aggregate gym PDF payload above the existing 16 MB base64 ceiling',()=>{
 const big=Buffer.from('%PDF-'+ 'a'.repeat(6_000_000));
 const oversized={fileName:'big.pdf',pdfBase64:big.toString('base64'),sha256:createHash('sha256').update(big).digest('hex')};
 expect(post({...gymPaymentsPayload,attachments:[oversized,{...oversized,fileName:'big2.pdf',sha256:'a'.repeat(64)}]}).status).toBe('rejected');
 expect(send).not.toHaveBeenCalled();
});
it('never sends again after an uncertain gym delivery, and rejects a changed attachment manifest',()=>{
 send.mockImplementationOnce(()=>{throw Error('interrupted')});
 expect(post(gymPaymentsPayload)).toMatchObject({status:'uncertain',key:gymPaymentsPayload.key});
 expect(post(gymPaymentsPayload)).toMatchObject({status:'uncertain',key:gymPaymentsPayload.key});
 expect(post({...gymPaymentsPayload,attachments:[...gymPaymentFiles].reverse()}).status).toBe('rejected');
 expect(send).toHaveBeenCalledOnce();
});
it('pins gym attachment names and hashes after a confirmed send',()=>{
 expect(post(gymPaymentsPayload).status).toBe('sent');
 expect(post({...gymPaymentsPayload,attachments:[gymPaymentFiles[0],{...gymPaymentFiles[1],fileName:'renamed.pdf'}]}).status).toBe('rejected');
 expect(post({...gymPaymentsPayload,attachments:[...gymPaymentFiles].reverse()}).status).toBe('rejected');
 expect(send).toHaveBeenCalledOnce();
});
it('does not acknowledge an older one-file gym send as two files, or resend that same delivery key',()=>{
 const single={...financePayload,key:gymPaymentsPayload.key,to:payload.to};
 expect(post(single).status).toBe('sent');
 expect(post(gymPaymentsPayload).status).toBe('rejected');
 expect(send).toHaveBeenCalledOnce();
});
it('keeps gym delivery uncertain for an unreadable prior receipt and does not resend',()=>{
 properties.set('finance_delivery_'+gymPaymentsPayload.key,'broken-json');
 expect(post(gymPaymentsPayload)).toMatchObject({status:'uncertain',key:gymPaymentsPayload.key});
 expect(send).not.toHaveBeenCalled();
});
it('does not start gym delivery while the gateway lock is busy or Gmail quota is exhausted',()=>{
 context.LockService={getScriptLock:()=>({tryLock:()=>false,releaseLock:()=>{}})};
 expect(post(gymPaymentsPayload)).toMatchObject({status:'busy',key:gymPaymentsPayload.key});
 expect(properties.has('finance_delivery_'+gymPaymentsPayload.key)).toBe(false);
 context.LockService={getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})};
 context.MailApp={sendEmail:send,getRemainingDailyQuota:()=>0};
 expect(post(gymPaymentsPayload).status).toBe('rejected');
 expect(properties.has('finance_delivery_'+gymPaymentsPayload.key)).toBe(false);
 expect(send).not.toHaveBeenCalled();
});

it.each(['rental','utility'])('blocks HTML, renamed HTML, hash mismatch or non-PDF filename for %s before sending',kind=>{
 const request={...payload,fileName:`KLGCR-${kind}-2026-12-approved.pdf`};
 for(const change of [{pdfBase64:undefined,invoiceHtml:'<html>code</html>'},{pdfBase64:Buffer.from('<html>code</html>').toString('base64')},{sha256:'a'.repeat(64)},{fileName:'invoice.html'}])expect(post({...request,...change}).status).toBe('rejected');
 expect(send).not.toHaveBeenCalled();expect(post(request)).toMatchObject({status:'sent',sha256:request.sha256});
});
it('does not resend legacy HTML sent records as corrected PDFs',()=>{
 properties.set('billing_delivery_'+payload.key,JSON.stringify({status:'sent',key:payload.key,sender:payload.from,to:payload.to,cc:payload.cc}));
 expect(post(payload)).toMatchObject({status:'sent'});expect(post(payload).sha256).toBeUndefined();expect(send).not.toHaveBeenCalled();
});
