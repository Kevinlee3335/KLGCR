/* KLGCR Gmail gateway v2. Deploy the existing Web App as klgcr.noreply@gmail.com.
 * Keep an existing WEBSITE_EMAIL_SECRET constant, or use Script Property KLGCR_GMAIL_WEB_APP_SECRET. It must match the existing website secret.
 * Manage deployments > Edit > New version > Execute as Me > Anyone. Keep its /exec URL.
 * This file contains no secret. Existing to/subject/text/html messages remain supported.
 */
var KLG_BILLING_FROM='klgcr.noreply@gmail.com';
var KLG_REPLY_TO='klgresidenceenquiry@gmail.com';
var KLG_BILLING_TO='account1@keanlenggroup.com';
var KLG_BILLING_CC=['klgcr.kevin@gmail.com','klgcr.fikri@gmail.com'];
function klgReply(value){return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);}
function doPost(e){
 var request;
 try{request=JSON.parse(e.postData.contents);}catch(ignore){return klgReply({ok:false,status:'rejected'});}
 var props=PropertiesService.getScriptProperties(),secret=typeof WEBSITE_EMAIL_SECRET!=='undefined'?WEBSITE_EMAIL_SECRET:props.getProperty('KLGCR_GMAIL_WEB_APP_SECRET');
 if(!secret||request.secret!==secret)return klgReply({ok:false,status:'rejected'});
 var sender=Session.getEffectiveUser().getEmail().toLowerCase();
 if(request.action==='billing-capabilities')return klgReply({ok:sender===KLG_BILLING_FROM,version:3,sender:sender,capabilities:['cc','billingPdf','idempotency']});
 if(request.action==='po-capabilities')return klgReply({ok:sender===KLG_BILLING_FROM,version:2,sender:sender,capabilities:['poPdf','officePoPdf','cc','idempotency']});
 if(request.action==='gym-payments-capabilities')return klgReply({ok:sender===KLG_BILLING_FROM,sender:sender,capabilities:['paymentEvidencePdfs','idempotency']});
 if(request.action==='gym-expiry-reminder-capabilities')return klgGymExpiryCapabilities(sender);
 if(request.action==='finance-capabilities')return klgReply({ok:sender===KLG_BILLING_FROM,version:3,sender:sender,capabilities:['financePdf','customerInvoicePdf','idempotency']});
 if(request.action==='compliance-capabilities')return klgReply({ok:sender===KLG_BILLING_FROM,sender:sender,invoiceCc:KLG_BILLING_TO,capabilities:['compliancePdf','invoiceCc','idempotency']});
 if(request.action==='flex-inspection-capabilities')return klgFlexInspectionCapabilities(request,sender);
 if(request.action==='compliance-send')return klgComplianceSend(request,props,sender);
 if(request.action==='flex-inspection-status')return klgFlexInspectionSend(request,props,sender,true);
 if(request.action==='flex-inspection-send')return klgFlexInspectionSend(request,props,sender,false);
 if(request.action==='gym-payments-send')return klgGymPaymentsSend(request,props,sender);
 if(request.action==='gym-expiry-reminder-send')return klgGymExpiryReminder(request,props,sender,false);
 if(request.action==='gym-expiry-reminder-status')return klgGymExpiryReminder(request,props,sender,true);
 if(request.action==='finance-send')return klgFinanceSend(request,props,sender);
 if(request.action==='po-send')return klgPoSend(request,props,sender);
 if(request.action==='billing-send')return klgBillingSend(request,props,sender);
 // Retains the old gateway contract for resident and membership notifications.
 if(request.action||!request.to||!request.subject||!request.text)throw new Error('Invalid mail request');
 if(sender!==KLG_BILLING_FROM)throw new Error('Authorize this gateway under klgcr.noreply@gmail.com');
 MailApp.sendEmail({to:String(request.to),subject:String(request.subject),body:String(request.text),htmlBody:request.html||undefined,name:'KLG Campus Residence',replyTo:KLG_REPLY_TO});
 return klgReply({ok:true,sender:sender});
}

// Renewal notices have no attachments. Keep their delivery namespace independent
// of finance documents, and never fall back to the unkeyed transactional action.
// Self-contained so these helpers can be appended without replacing a live gateway.
var KLG_GYM_EXPIRY_FROM='klgcr.noreply@gmail.com';
var KLG_GYM_EXPIRY_REPLY_TO='klgresidenceenquiry@gmail.com';
function klgGymExpiryReply(value){return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);}
function klgGymExpiryCapabilities(sender){return klgGymExpiryReply({ok:sender===KLG_GYM_EXPIRY_FROM,version:1,sender:sender,capabilities:['gymExpiryReminder','idempotency','renewalQr']});}
function klgGymExpiryIdentity(request,sender){
 return sender===KLG_GYM_EXPIRY_FROM&&request.from===KLG_GYM_EXPIRY_FROM&&
  typeof request.key==='string'&&/^gym_expiry_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(request.key)&&
  typeof request.to==='string'&&request.to===request.to.trim()&&request.to.length<=254&&
  /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(request.to)&&
  typeof request.sha256==='string'&&/^[0-9a-f]{64}$/.test(request.sha256)&&
  !['attachments','pdfBase64','fileName','inlineImages','cc','bcc'].some(function(field){return Object.prototype.hasOwnProperty.call(request,field);});
}

function klgGymExpiryDigest(request){
 // The app and PostgreSQL use this same unambiguous UTF-8 byte-length framing.
 // Do not use JavaScript string.length: names and message text can be Unicode.
 var canonical=[request.to,request.subject,request.text,request.html].map(function(value){
  return Utilities.newBlob(value).getBytes().length+':'+value;
 }).join('');
 return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,canonical)
  .map(function(byte){return ('0'+((byte+256)%256).toString(16)).slice(-2);}).join('');
}

function klgGymExpiryReminder(request,props,sender,statusOnly){
 if(!klgGymExpiryIdentity(request,sender))return klgGymExpiryReply({ok:false,status:'rejected'});
 var key=request.key,to=request.to,hash=request.sha256;
 if(!statusOnly&&(
  typeof request.subject!=='string'||!request.subject.trim()||request.subject.length>200||/[\r\n]/.test(request.subject)||
  typeof request.text!=='string'||!request.text.trim()||request.text.length>100000||
  typeof request.html!=='string'||!request.html.trim()||request.html.length>200000||
  /<(?:script|iframe|object|embed|form|input)\b/i.test(request.html)||
  klgGymExpiryDigest(request)!==hash))return klgGymExpiryReply({ok:false,status:'rejected',key:key});
 var property='gym_expiry_delivery_'+key,lock=LockService.getScriptLock();
 if(!lock.tryLock(10000))return klgGymExpiryReply(statusOnly
  ?{ok:false,status:'busy',key:key}
  :{ok:false,status:'busy',code:'gateway_busy',noSend:true,key:key,sender:sender,to:to,sha256:hash});
 try{
  var prior=props.getProperty(property),saved;
  if(prior){
   try{saved=JSON.parse(prior);}catch(error){return klgGymExpiryReply({ok:false,status:'uncertain',key:key});}
   if(!saved||saved.key!==key||saved.sender!==sender||saved.to!==to||saved.sha256!==hash)
    return klgGymExpiryReply({ok:false,status:'rejected',key:key});
   if(saved.status==='sent'&&saved.ok===true&&typeof saved.sentAt==='string'&&isFinite(Date.parse(saved.sentAt)))return klgGymExpiryReply(saved);
   // A started write survives even if MailApp or the execution is interrupted.
   return klgGymExpiryReply({ok:false,status:'uncertain',key:key,sender:sender,to:to,sha256:hash});
  }
  if(statusOnly)return klgGymExpiryReply({ok:true,status:'missing',key:key,sender:sender,to:to,sha256:hash});
  if(MailApp.getRemainingDailyQuota()<1)return klgGymExpiryReply({ok:false,status:'rejected',code:'quota_exceeded',noSend:true,key:key,sender:sender,to:to,sha256:hash});
  props.setProperty(property,JSON.stringify({status:'started',key:key,sender:sender,to:to,sha256:hash,startedAt:new Date().toISOString()}));
  try{
   MailApp.sendEmail({to:to,subject:request.subject,body:request.text,htmlBody:request.html,
    name:'KLG Campus Residence',replyTo:KLG_GYM_EXPIRY_REPLY_TO});
  }catch(error){return klgGymExpiryReply({ok:false,status:'uncertain',key:key,sender:sender,to:to,sha256:hash});}
  var receipt={ok:true,status:'sent',key:key,sender:sender,to:to,sha256:hash,sentAt:new Date().toISOString()};
  try{props.setProperty(property,JSON.stringify(receipt));}
  catch(error){return klgGymExpiryReply({ok:false,status:'uncertain',key:key,sender:sender,to:to,sha256:hash});}
  return klgGymExpiryReply(receipt);
 }finally{lock.releaseLock();}
}

// Flex contract 2: isolated from all other mail routes. The website must
// validate the three-page signed PDF and freeze it in private storage first.
function klgFlexInspectionCapabilities(request,sender){
 return klgReply({ok:request.contract===2&&sender===KLG_BILLING_FROM,contract:2,sender:sender,
  capabilities:['combinedPdf','cc','idempotency','sha256','status']});
}
function klgFlexInspectionAddress(address){
 return typeof address==='string'&&address===address.trim()&&address.length<=254&&
  /^[a-z0-9_%+-]+(?:\.[a-z0-9_%+-]+)*@flex\.com$/i.test(address)&&address.indexOf('@')<=64;
}
function klgFlexInspectionSha(bytes){
 return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,bytes)
  .map(function(byte){return ('0'+((byte+256)%256).toString(16)).slice(-2);}).join('');
}
function klgFlexInspectionSend(request,props,sender,statusOnly){
 var key=request.key,to=request.to,cc=request.cc,hash=request.sha256;
 if(request.contract!==2||sender!==KLG_BILLING_FROM||request.from!==KLG_BILLING_FROM||!klgFlexInspectionAddress(to)||
    !Array.isArray(cc)||cc.length!==2||!cc.every(klgFlexInspectionAddress)||
    new Set([to,cc[0],cc[1]].map(function(address){return address.toLowerCase();})).size!==3||
    typeof key!=='string'||!/^flex-inspection_[2-9][0-9]{3}-(0[1-9]|1[0-2])$/.test(key)||
    key==='flex-inspection_2026-12'||Object.prototype.hasOwnProperty.call(request,'bcc')||
    Object.prototype.hasOwnProperty.call(request,'attachments'))return klgReply({ok:false,status:'rejected'});
 var identity={key:key,sender:sender,to:to,cc:cc};
 var bytes;
 if(!statusOnly){
  var period=key.slice(-7),pdf=request.pdfBase64;
  if(typeof hash!=='string'||!/^[0-9a-f]{64}$/.test(hash)||
     typeof pdf!=='string'||pdf.length>16000000||pdf.length%4!==0||!/^JVBERi0[A-Za-z0-9+/]*={0,2}$/.test(pdf)||
     request.fileName!=='Flex-Fire-Safety-Inspection-'+period+'.pdf'||
     request.subject!=='Flex monthly fire safety inspection - '+period||
     typeof request.text!=='string'||!request.text.trim()||request.text.length>100000||
     (request.html!=null&&(typeof request.html!=='string'||request.html.length>200000)))
   return klgReply(Object.assign({ok:false,status:'rejected',noSend:true},identity));
  try{bytes=Utilities.base64Decode(pdf);}catch(error){return klgReply(Object.assign({ok:false,status:'rejected',noSend:true},identity));}
  // Array.prototype.map works with Apps Script signed byte arrays and test buffers.
  var eof=Array.prototype.map.call(bytes.slice(Math.max(0,bytes.length-1024)),function(byte){return String.fromCharCode((byte+256)%256);}).join('');
  if(bytes.length<100||bytes.length>12000000||bytes[0]!==37||bytes[1]!==80||bytes[2]!==68||bytes[3]!==70||bytes[4]!==45||
     !/%%EOF\s*$/.test(eof)||klgFlexInspectionSha(bytes)!==hash)
   return klgReply(Object.assign({ok:false,status:'rejected',noSend:true},identity));
 }
 var lock=LockService.getScriptLock();
 if(!lock.tryLock(10000))return klgReply(Object.assign({ok:false,status:'busy'},identity));
 try{
  var prior=props.getProperty(key);
  if(prior){
   var saved;
   try{saved=JSON.parse(prior);}catch(error){return klgReply(Object.assign({ok:false,status:'uncertain'},identity));}
   if(!saved||saved.to!==to||JSON.stringify(saved.cc)!==JSON.stringify(cc))
    return klgReply(Object.assign({ok:false,status:'rejected'},identity));
   if(!saved.sha256||saved.key!==key||saved.sender!==sender)
    return klgReply(Object.assign({ok:false,status:'uncertain'},identity));
   if(!statusOnly&&saved.sha256!==hash)return klgReply(Object.assign({ok:false,status:'rejected'},identity));
   if(saved.status==='sent'&&saved.ok===true&&typeof saved.sentAt==='string'&&isFinite(Date.parse(saved.sentAt)))return klgReply(saved);
   return klgReply(Object.assign({ok:false,status:'uncertain',sha256:saved.sha256},identity));
  }
  if(statusOnly)return klgReply(Object.assign({ok:true,status:'missing'},identity));
  if(MailApp.getRemainingDailyQuota()<1+cc.length)return klgReply(Object.assign({ok:false,status:'rejected',noSend:true},identity));
  var attachment=Utilities.newBlob(bytes,'application/pdf',request.fileName);
  var message={to:to,cc:cc.join(','),subject:request.subject,body:request.text,htmlBody:request.html||undefined,
   attachments:[attachment],name:'KLG Campus Residence',replyTo:KLG_REPLY_TO};
  // Persist the claim before contacting Gmail, and retain it on an ambiguous
  // failure. No automatic retry may ever invoke MailApp a second time.
  props.setProperty(key,JSON.stringify(Object.assign({status:'started',sha256:hash,startedAt:new Date().toISOString()},identity)));
  try{MailApp.sendEmail(message);}catch(error){return klgReply(Object.assign({ok:false,status:'uncertain',sha256:hash},identity));}
  var receipt=Object.assign({ok:true,status:'sent',sha256:hash,sentAt:new Date().toISOString()},identity);
  try{props.setProperty(key,JSON.stringify(receipt));}
  catch(error){return klgReply(Object.assign({ok:false,status:'uncertain',sha256:hash},identity));}
  return klgReply(receipt);
 }finally{lock.releaseLock();}
}

function klgComplianceSha(value){
 return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,value)
  .map(function(byte){return ('0'+((byte+256)%256).toString(16)).slice(-2);}).join('');
}

function klgComplianceSend(request,props,sender){
 var kind=request.kind,to=request.to,key=request.key,hash=request.sha256;
 var cc=kind==='invoice'?[KLG_BILLING_TO]:[];
 var singleAddress=typeof to==='string'&&to.length<=254&&/^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(to);
 var local=singleAddress?to.split('@')[0]:'';
 var internal=singleAddress&&(/@(?:[^@.]+\.)*(?:keanlenggroup\.com|klgresidence\.com)$/.test(to)||/^klgcr\..+@gmail\.com$/.test(to)||to===KLG_REPLY_TO||to===KLG_BILLING_FROM||to==='klgcampus@gmail.com');
 if(sender!==KLG_BILLING_FROM||request.from!==KLG_BILLING_FROM||
    (kind!=='quotation'&&kind!=='invoice')||!singleAddress||internal||
    /^(?:no[._-]?reply|do[._-]?not[._-]?reply)(?:[+._-]|$)/i.test(local)||
    JSON.stringify(request.cc)!==JSON.stringify(cc)||
    typeof hash!=='string'||!/^[0-9a-f]{64}$/.test(hash)||
    typeof key!=='string'||!/^compliance_[0-9a-f]{64}$/.test(key)||
    typeof request.subject!=='string'||!request.subject||request.subject.length>200||/[\r\n]/.test(request.subject)||
    typeof request.text!=='string'||!request.text)return klgReply({ok:false,status:'rejected'});
 if(key!=='compliance_'+klgComplianceSha(kind+'\n'+to+'\n'+hash))return klgReply({ok:false,status:'rejected'});
 var pdf=request.pdfBase64;
 if(typeof pdf!=='string'||pdf.length>16000000||pdf.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(pdf))
  return klgReply({ok:false,status:'rejected'});
 var lock=LockService.getScriptLock();
 if(!lock.tryLock(10000))return klgReply({ok:false,status:'busy'});
 try{
  var prior=props.getProperty(key);
  if(prior){
   var saved=JSON.parse(prior);
   return klgReply(saved.status==='sent'?saved:{ok:false,status:'uncertain',key:key});
  }
  if(MailApp.getRemainingDailyQuota()<1+cc.length)return klgReply({ok:false,status:'rejected'});
  var bytes=Utilities.base64Decode(pdf),header=false;
  for(var i=0;i+4<Math.min(1024,bytes.length);i++){
   if(bytes[i]===37&&bytes[i+1]===80&&bytes[i+2]===68&&bytes[i+3]===70&&bytes[i+4]===45){header=true;break;}
  }
  if(!header||klgComplianceSha(bytes)!==hash)return klgReply({ok:false,status:'rejected'});
  var fileName=String(request.fileName||'Supplier-document.pdf').replace(/[\r\n\\/\u0000-\u001f\u007f]/g,'_').slice(0,180);
  if(!/\.pdf$/i.test(fileName))fileName+='.pdf';
  var attachment=Utilities.newBlob(bytes,'application/pdf',fileName);
  var message={to:to,subject:request.subject,body:request.text,htmlBody:request.html||undefined,attachments:[attachment],name:'KLG Campus Residence',replyTo:KLG_REPLY_TO};
  if(cc.length)message.cc=cc.join(',');
  // A stopped execution after invoking Gmail cannot trigger a second copy.
  props.setProperty(key,JSON.stringify({status:'started',startedAt:new Date().toISOString()}));
  try{MailApp.sendEmail(message);}catch(error){return klgReply({ok:false,status:'uncertain',key:key});}
  var receipt={ok:true,status:'sent',key:key,kind:kind,sender:sender,to:to,cc:cc,sha256:hash,sentAt:new Date().toISOString()};
  props.setProperty(key,JSON.stringify(receipt));return klgReply(receipt);
 }finally{lock.releaseLock();}
}

function klgBillingSend(request,props,sender){
 if(sender!==KLG_BILLING_FROM||request.from!==KLG_BILLING_FROM||request.to!==KLG_BILLING_TO||JSON.stringify(request.cc)!==JSON.stringify(KLG_BILLING_CC)||!/^[0-9a-f-]{36}$/i.test(request.key||'')||typeof request.pdfBase64!=='string'||request.pdfBase64.length>16000000||request.pdfBase64.length%4!==0||!/^JVBERi0[A-Za-z0-9+/]*={0,2}$/.test(request.pdfBase64)||typeof request.sha256!=='string'||!/^[0-9a-f]{64}$/.test(request.sha256)||typeof request.fileName!=='string'||!/^KLGCR-(rental|utility)-[0-9]{4}-(0[1-9]|1[0-2])-approved\.pdf$/.test(request.fileName)||!request.subject||!request.text)return klgReply({ok:false,status:'rejected'});
 var bytes=Utilities.base64Decode(request.pdfBase64);
 if(klgComplianceSha(bytes)!==request.sha256)return klgReply({ok:false,status:'rejected'});
 var property='billing_delivery_'+request.key,lock=LockService.getScriptLock();
 if(!lock.tryLock(10000))return klgReply({ok:false,status:'busy'});
 try{
  var prior=props.getProperty(property);
  if(prior){var receipt=JSON.parse(prior);return klgReply(receipt.status==='sent'?receipt:{ok:false,status:'uncertain',key:request.key});}
  if(MailApp.getRemainingDailyQuota()<3)return klgReply({ok:false,status:'rejected'});
  var attachment=Utilities.newBlob(bytes,'application/pdf',request.fileName);
  // Write before MailApp: a stopped execution must never trigger another copy blindly.
  props.setProperty(property,JSON.stringify({status:'started',startedAt:new Date().toISOString()}));
  try{MailApp.sendEmail({to:KLG_BILLING_TO,cc:KLG_BILLING_CC.join(','),subject:String(request.subject),body:String(request.text),htmlBody:request.html||undefined,attachments:[attachment],name:'KLG Campus Residence',replyTo:KLG_REPLY_TO});}catch(error){return klgReply({ok:false,status:'uncertain',key:request.key});}
  var receipt={ok:true,status:'sent',key:request.key,sender:sender,to:KLG_BILLING_TO,cc:KLG_BILLING_CC,sha256:request.sha256,sentAt:new Date().toISOString()};
  props.setProperty(property,JSON.stringify(receipt));return klgReply(receipt);
 }finally{lock.releaseLock();}
}

// Building Material destinations are fixed independently of Rental/Utilities.
function klgPoSend(request,props,sender){
 var office=request.to==='khet_loong@yahoo.com';
 var to=office?'khet_loong@yahoo.com':'purchasing@keanlenggroup.com',cc=office?[]:KLG_BILLING_CC;
 if(sender!==KLG_BILLING_FROM||request.from!==KLG_BILLING_FROM||request.to!==to||JSON.stringify(request.cc)!==JSON.stringify(cc)||!/^po_[0-9a-f-]{36}_r[1-9][0-9]*$/i.test(request.key||'')||typeof request.pdfBase64!=='string'||request.pdfBase64.length>16000000||!/^JVBERi0[A-Za-z0-9+/]*={0,2}$/.test(request.pdfBase64)||!request.subject||!request.text)return klgReply({ok:false,status:'rejected'});
 var property=request.key,lock=LockService.getScriptLock();
 if(!lock.tryLock(10000))return klgReply({ok:false,status:'busy'});
 try{
  var prior=props.getProperty(property);
  if(prior){var receipt=JSON.parse(prior);return klgReply(receipt.status==='sent'?receipt:{ok:false,status:'uncertain',key:request.key});}
  if(MailApp.getRemainingDailyQuota()<3)return klgReply({ok:false,status:'rejected'});
  var attachment=Utilities.newBlob(Utilities.base64Decode(request.pdfBase64),'application/pdf',String(request.fileName||'KLGCR-approved-PO.pdf').replace(/[^A-Za-z0-9._-]/g,'_'));
  props.setProperty(property,JSON.stringify({status:'started',startedAt:new Date().toISOString()}));
  try{MailApp.sendEmail({to:to,cc:cc.join(','),subject:String(request.subject),body:String(request.text),htmlBody:request.html||undefined,attachments:[attachment],name:'KLG Campus Residence',replyTo:KLG_REPLY_TO});}catch(error){return klgReply({ok:false,status:'uncertain',key:request.key});}
  var receipt={ok:true,status:'sent',key:request.key,sender:sender,to:to,cc:cc,sentAt:new Date().toISOString()};
  props.setProperty(property,JSON.stringify(receipt));return klgReply(receipt);
 }finally{lock.releaseLock();}
}

// Official receipts, company statements and confirmed customer invoice packages.
function klgFinanceSend(request,props,sender){
 if(sender!==KLG_BILLING_FROM||request.from!==KLG_BILLING_FROM||!/^((receipt|membership|statement|invoice)_[0-9a-f-]{36})$/i.test(request.key||'')||!/^\S+@\S+\.\S+$/.test(request.to||'')||/[\r\n,;]/.test(request.to)||typeof request.pdfBase64!=='string'||request.pdfBase64.length>16000000||!/^JVBERi0[A-Za-z0-9+/]*={0,2}$/.test(request.pdfBase64)||!request.subject||!request.text)return klgReply({ok:false,status:'rejected'});
 var property='finance_delivery_'+request.key,lock=LockService.getScriptLock();
 if(!lock.tryLock(10000))return klgReply({ok:false,status:'busy'});
 try{
  var prior=props.getProperty(property);
  if(prior){var previous=JSON.parse(prior);return klgReply(previous.status==='sent'?previous:{ok:false,status:'uncertain',key:request.key});}
  if(MailApp.getRemainingDailyQuota()<1)return klgReply({ok:false,status:'rejected'});
  var attachment=Utilities.newBlob(Utilities.base64Decode(request.pdfBase64),'application/pdf',String(request.fileName||'KLGCR-Receipt.pdf').replace(/[^A-Za-z0-9._-]/g,'_'));
  props.setProperty(property,JSON.stringify({status:'started',startedAt:new Date().toISOString()}));
  try{MailApp.sendEmail({to:request.to,subject:String(request.subject),body:String(request.text),htmlBody:request.html||undefined,attachments:[attachment],name:'KLG Campus Residence',replyTo:KLG_REPLY_TO});}catch(error){return klgReply({ok:false,status:'uncertain',key:request.key});}
  var receipt={ok:true,status:'sent',key:request.key,sender:sender,to:request.to,sentAt:new Date().toISOString()};
  props.setProperty(property,JSON.stringify(receipt));return klgReply(receipt);
 }finally{lock.releaseLock();}
}


// The approved monthly gym payment list and its directly viewable supporting PDF.
// Keep the existing finance delivery namespace: a legacy single-file send must
// never be silently acknowledged as a successful two-file delivery or resent.
function klgGymPaymentsSend(request,props,sender){
 var key=request.key,files=request.attachments;
 if(sender!==KLG_BILLING_FROM||request.from!==KLG_BILLING_FROM||request.to!==KLG_BILLING_TO||
    typeof key!=='string'||!/^membership_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(key)||
    !Array.isArray(files)||files.length!==2||
    (request.cc!=null&&(!Array.isArray(request.cc)||request.cc.length!==0))||request.bcc!=null||
    typeof request.subject!=='string'||!request.subject.trim()||request.subject.length>200||/[\r\n]/.test(request.subject)||
    typeof request.text!=='string'||!request.text.trim()||(request.html!=null&&typeof request.html!=='string')){
  return klgReply({ok:false,status:'rejected',key:key});
 }
 var total=0,names=[],hashes=[],attachments=[];
 for(var i=0;i<files.length;i++){
  var file=files[i];
  if(!file||typeof file.fileName!=='string'||!/^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,174}\.pdf$/.test(file.fileName)||
     typeof file.sha256!=='string'||!/[0-9a-f]{64}/.test(file.sha256)||file.sha256.length!==64||
     typeof file.pdfBase64!=='string'||file.pdfBase64.length%4!==0||!/^JVBERi0[A-Za-z0-9+/]*={0,2}$/.test(file.pdfBase64)){
   return klgReply({ok:false,status:'rejected',key:key});
  }
  total+=file.pdfBase64.length;
  if(total>16000000||names.indexOf(file.fileName.toLowerCase())!==-1||hashes.indexOf(file.sha256)!==-1){
   return klgReply({ok:false,status:'rejected',key:key});
  }
  var bytes;
  try{bytes=Utilities.base64Decode(file.pdfBase64);}catch(error){return klgReply({ok:false,status:'rejected',key:key});}
  var digest=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,bytes)
   .map(function(byte){return ('0'+((byte+256)%256).toString(16)).slice(-2);}).join('');
  if(digest!==file.sha256)return klgReply({ok:false,status:'rejected',key:key});
  names.push(file.fileName.toLowerCase());hashes.push(file.sha256);
  attachments.push(Utilities.newBlob(bytes,'application/pdf',file.fileName));
 }
 var manifest=files.map(function(file){return {fileName:file.fileName,sha256:file.sha256};});
 var property='finance_delivery_'+key,lock=LockService.getScriptLock();
 if(!lock.tryLock(10000))return klgReply({ok:false,status:'busy',key:key});
 try{
  var prior=props.getProperty(property);
  if(prior){
   var previous;
   try{previous=JSON.parse(prior);}catch(error){return klgReply({ok:false,status:'uncertain',key:key});}
   if(!previous||previous.to!==KLG_BILLING_TO||JSON.stringify(previous.attachments)!==JSON.stringify(manifest)){
    return klgReply({ok:false,status:'rejected',key:key});
   }
   return klgReply(previous.status==='sent'?previous:{ok:false,status:'uncertain',key:key});
  }
  if(MailApp.getRemainingDailyQuota()<1)return klgReply({ok:false,status:'rejected',key:key});
  props.setProperty(property,JSON.stringify({status:'started',to:KLG_BILLING_TO,attachments:manifest,startedAt:new Date().toISOString()}));
  try{MailApp.sendEmail({to:KLG_BILLING_TO,subject:request.subject,body:request.text,htmlBody:request.html||undefined,
   attachments:attachments,name:'KLG Campus Residence',replyTo:KLG_REPLY_TO});}
  catch(error){return klgReply({ok:false,status:'uncertain',key:key});}
  var receipt={ok:true,status:'sent',key:key,sender:sender,to:KLG_BILLING_TO,attachments:manifest,attachmentHashes:hashes,sentAt:new Date().toISOString()};
  props.setProperty(property,JSON.stringify(receipt));return klgReply(receipt);
 }finally{lock.releaseLock();}
}
