/* Candidate companion for the existing payment importer. No new trigger.
 * Keep disabled until server, isolated send/reply tests and mailbox consent pass.
 */
var PAYMENT_JOEY_RECIPIENT='account1@keanlenggroup.com';
var PAYMENT_JOEY_REQUEST='Hi Joey,\n\nPlease verify this payment against the bank records and reply with "Received" or "Not Received".\n\nThank you.';
var PAYMENT_JOEY_NOT_RECEIVED='Dear Tenant,\n\nOur Accounts Department has checked and confirmed that the payment has not been received.\n\nKindly recheck your payment transaction and provide us with the updated payment proof.\n\nThank you.';
function paymentJoeyApi_(config,body){
 var response=UrlFetchApp.fetch(config.url.replace(/\/ingest$/,'/joey'),{
  method:'post',contentType:'application/json',headers:{Authorization:'Bearer '+config.token},
  payload:JSON.stringify(body),muteHttpExceptions:true,followRedirects:false
 });
 if(response.getResponseCode()!==200)throw Error('Joey workflow HTTP '+response.getResponseCode());
 return JSON.parse(response.getContentText());
}
function paymentJoeyAddress_(header){return String((String(header).match(/<([^<>]+)>\s*$/)||[null,header])[1]).trim().toLowerCase();}
function paymentJoeyBytes_(id,part){
 var body=part.body||{};
 if(body.attachmentId)return paymentMailDecode_(Gmail.Users.Messages.Attachments.get('me',id,body.attachmentId).data);
 return body.data?paymentMailDecode_(body.data):[];
}
function paymentJoeyText_(id,part){
 return Utilities.newBlob(paymentJoeyBytes_(id,part)).getDataAsString('UTF-8');
}
function paymentJoeyContent_(message){
 var plain=[],html=[],parts=[],other=false;
 function walk(part){
  var name=part.filename||'',mime=String(part.mimeType||'').toLowerCase(),body=part.body||{};
  if(!name&&mime==='text/plain'){plain.push(paymentJoeyText_(message.id,part));}
  else if(!name&&mime==='text/html'){html.push(paymentJoeyText_(message.id,part));}
  else if(mime==='application/pdf'||mime.indexOf('image/')===0||/\.(pdf|png|jpe?g|webp|heic|heif|gif|tiff?|bmp)$/i.test(name)){
   var inline=/^inline(?:;|$)/i.test(paymentMailHeader_(part,'content-disposition'))||Boolean(paymentMailHeader_(part,'content-id'));
   var brand=inline&&Number(body.size)<=30000&&/^(?:logo|signature|facebook|instagram|linkedin|twitter|whatsapp|icon|spacer|tracking)(?:[_. -]|\d|$)/i.test(name);
   if(!brand)parts.push(part);
  }else if(name||mime==='message/rfc822'){other=true;}
  (part.parts||[]).forEach(walk);
 }
 walk(message.payload||{});
 return {plain:plain.join('\n'),html:html.join('\n'),parts:parts,other:other};
}
function paymentJoeyEscape_(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
// Reconstruct original HTML with allowlisted formatting and escaped text.
// No original attributes, scripts, forms, remote images or CSS enter outgoing HTML.
function paymentJoeyHtmlQuote_(raw){
 var input=String(raw).replace(/<!--[\s\S]*?-->/g,'').replace(/<(head|script|style|iframe|object|svg|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'');
 var tokens=input.match(/<\/?[a-zA-Z][^<>"']*(?:(?:"[^"]*"|'[^']*')[^<>"']*)*>|[^<]+|</g)||[];
 var tags={p:1,div:1,br:1,b:1,strong:1,i:1,em:1,u:1,ul:1,ol:1,li:1,table:1,tr:1,td:1,th:1,tbody:1,thead:1,blockquote:1,hr:1};
 var out=[],plain=[];
 tokens.forEach(function(token){
   var parsed=token.match(/^<(\/?)([a-zA-Z0-9]+)\b/);
   if(parsed){
     var name=parsed[2].toLowerCase(),end=parsed[1];
     if(Object.prototype.hasOwnProperty.call(tags,name))out.push('<'+end+name+'>');
     if(/^(p|div|br|li|tr|hr|blockquote)$/.test(name))plain.push('\n');
     if(/^(td|th)$/.test(name))plain.push(' ');
     if(name==='img'&&!end){out.push('[Image in original email; payment proof attached where applicable]');plain.push('[Image in original email]');}
     if(name==='a'&&!end){
       var href=token.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
       if(href){var link=(href[1]||href[2]||'').trim(); if(/^https?:\/\//i.test(link)){out.push(' ['+paymentJoeyEscape_(link)+'] ');plain.push(' ['+link+'] ');}}
     }
   }else{
     var safe=paymentJoeyEscape_(token).replace(/&amp;((?:#\d{1,7}|#x[a-f0-9]{1,6}|[a-z][a-z0-9]{1,30});)/gi,'&$1');
     out.push(safe);plain.push(token.replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&').replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&quot;/gi,'"').replace(/&#39;/gi,"'"));
   }
 });
 return {html:out.join(''),plain:plain.join('').trim()};
}
// HTML-only replies may contain quoted previous mail. Discard it *before* extracting
// the first decision; a quote alone must never count as Joey's new answer.
function paymentJoeyReplyText_(content){
 if(content.plain.trim())return content.plain;
 if(!content.html)return '';
 var beforeQuote=content.html.split(/<blockquote\b|<div\b[^>]*class\s*=\s*["'][^"']*\b(?:gmail_quote|yahoo_quoted)\b|<div\b[^>]*id\s*=\s*["'](?:divRplyFwdMsg|replyForwardContainer)["']/i)[0];
 return paymentJoeyHtmlQuote_(beforeQuote).plain;
}
function paymentJoeyEncode_(s){return Utilities.base64Encode(Utilities.newBlob(String(s)).getBytes());}
function paymentJoeyChunk_(value){return String(value).match(/.{1,76}/g).join('\r\n');}
function paymentJoeySafeHeader_(value){return String(value).replace(/[\r\n\0]/g,' ').trim();}
function paymentJoeyRfc_(value){return /^<[^<>\s\r\n]{1,500}>$/.test(String(value));}
function paymentJoeyMime_(opts){
 var boundary='klg-'+Utilities.getUuid(),alt='alt-'+Utilities.getUuid();
 var lines=['From: KLG Campus Residence <'+PAYMENT_MAILBOX+'>','To: '+opts.recipient,
  'Reply-To: '+PAYMENT_MAILBOX,'Subject: =?UTF-8?B?'+paymentJoeyEncode_(paymentJoeySafeHeader_(opts.subject))+'?=','MIME-Version: 1.0'];
 if(opts.inReplyTo){lines.push('In-Reply-To: '+opts.inReplyTo,'References: '+opts.inReplyTo);}
 lines.push('Content-Type: multipart/mixed; boundary="'+boundary+'"','',
  '--'+boundary,'Content-Type: multipart/alternative; boundary="'+alt+'"','',
  '--'+alt,'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',paymentJoeyChunk_(paymentJoeyEncode_(opts.text)),
  '--'+alt,'Content-Type: text/html; charset=UTF-8','Content-Transfer-Encoding: base64','',paymentJoeyChunk_(paymentJoeyEncode_(opts.html)),
  '--'+alt+'--','');
 if(opts.pdf)lines.push('--'+boundary,'Content-Type: application/pdf; name="Payment Proof.pdf"','Content-Disposition: attachment; filename="Payment Proof.pdf"','Content-Transfer-Encoding: base64','',paymentJoeyChunk_(Utilities.base64Encode(opts.pdf)),'');
 lines.push('--'+boundary+'--','');return Utilities.base64EncodeWebSafe(Utilities.newBlob(lines.join('\r\n')).getBytes());
}
function paymentJoeyHtml_(text){
 return '<div style="font-family:Arial,sans-serif"><div style="background:#181818;color:#d8b55c;padding:18px">KLG CAMPUS RESIDENCE</div><p style="white-space:pre-wrap">'+paymentJoeyEscape_(text)+'</p><div style="border-top:1px solid #b49a62;padding:12px">KLG Campus Residence Management</div></div>';
}
function paymentJoeyPrepared_(job){
 var original=Gmail.Users.Messages.get('me',job.gmailId,{format:'full'}),p=original.payload||{};
 if(original.id!==job.gmailId||original.threadId!==job.threadId||paymentJoeyAddress_(paymentMailHeader_(p,'from'))!==job.tenant)throw Error('Original sender mismatch');
 if(!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(job.tenant)||job.tenant===PAYMENT_JOEY_RECIPIENT||job.tenant===PAYMENT_MAILBOX)throw Error('Invalid tenant recipient');
 var subject=paymentJoeySafeHeader_(paymentMailHeader_(p,'subject')||'(No subject)'),messageId=paymentMailHeader_(p,'message-id');
 if(job.kind==='notice'){
  if(job.recipient!==job.tenant||!paymentJoeyRfc_(messageId))throw Error('Unsafe tenant reply destination');
  return {recipient:job.tenant,subject:'Re: '+subject,text:PAYMENT_JOEY_NOT_RECEIVED,html:paymentJoeyHtml_(PAYMENT_JOEY_NOT_RECEIVED),inReplyTo:messageId,threadId:original.threadId};
 }
 if(job.recipient!==PAYMENT_JOEY_RECIPIENT||!job.pdf)throw Error('Unsafe Joey destination');
 var content=paymentJoeyContent_(original);
 // Only complete original evidence may be forwarded: compare every non-brand part with archive.
 if(content.other||content.parts.length!==job.pdf.parts.length||!content.parts.length)throw Error('Incomplete original evidence');
 content.parts.forEach(function(part){
  var bytes=paymentJoeyBytes_(original.id,part),record=job.pdf.parts.find(function(a){return a.id===(part.partId||'0');});
  if(!record||bytes.length!==record.size||paymentMailHash_(bytes)!==record.hash)throw Error('Original proof differs from archive');
 });
 var originalHtml=content.html?paymentJoeyHtmlQuote_(content.html):null;
 if(!content.plain.trim()&&originalHtml)content.plain=originalHtml.plain;
 var header='---------- Forwarded message ----------\nFrom: '+paymentJoeySafeHeader_(paymentMailHeader_(p,'from'))+'\nDate: '+paymentJoeySafeHeader_(paymentMailHeader_(p,'date'))+'\nSubject: '+subject+'\nTo: '+paymentJoeySafeHeader_(paymentMailHeader_(p,'to'))+'\n\n';
 if(!/^https:\/\//i.test(job.pdf.url))throw Error('Invalid proof download URL');
 var response=UrlFetchApp.fetch(job.pdf.url,{muteHttpExceptions:true,followRedirects:false});
 var pdf=response.getContent();
 if(response.getResponseCode()!==200||pdf.length!==job.pdf.size||paymentMailHash_(pdf)!==job.pdf.hash||Utilities.newBlob(pdf.slice(0,5)).getDataAsString()!=='%PDF-')throw Error('Could not verify PDF');
 var text=PAYMENT_JOEY_REQUEST+'\n\n'+header+content.plain;
 if(text.length>180000)throw Error('Original message too large');
 return {recipient:PAYMENT_JOEY_RECIPIENT,subject:'Fwd: '+subject+' [KLGCR Payment '+job.id+']',text:text,html:originalHtml?paymentJoeyHtml_(PAYMENT_JOEY_REQUEST+'\n\n'+header)+'<blockquote>'+originalHtml.html+'</blockquote>':paymentJoeyHtml_(text),pdf:pdf};
}
function paymentJoeyRunJob_(config,job){
 var opts;
 try{opts=paymentJoeyPrepared_(job);}catch(error){
  paymentJoeyApi_(config,{op:'finish',kind:job.kind,id:job.id,claim:job.claim,state:'blocked'});return;
 }
 var attempted=false;
 try{
  var payload={raw:paymentJoeyMime_(opts)};if(opts.threadId)payload.threadId=opts.threadId;
  attempted=true;
  var sent=Gmail.Users.Messages.send(payload,'me');
  var message=Gmail.Users.Messages.get('me',sent.id,{format:'metadata',metadataHeaders:['From','To','Message-ID']});
  var p=message.payload||{},rfc=paymentMailHeader_(p,'message-id');
  if((message.labelIds||[]).indexOf('SENT')<0||paymentJoeyAddress_(paymentMailHeader_(p,'from'))!==PAYMENT_MAILBOX||paymentJoeyAddress_(paymentMailHeader_(p,'to'))!==opts.recipient||!paymentJoeyRfc_(rfc))throw Error('Sent verification failed');
  paymentJoeyApi_(config,{op:'finish',kind:job.kind,id:job.id,claim:job.claim,state:'sent',gmailId:message.id,threadId:message.threadId,rfcId:rfc});
 }catch(error){
  // Never repeat a send whose response or callback is uncertain.
  paymentJoeyApi_(config,{op:'finish',kind:job.kind,id:job.id,claim:job.claim,state:attempted?'uncertain':'blocked'});
 }
}
function paymentJoeyScan_(config,deadline){
 var properties=PropertiesService.getScriptProperties(),cursorKey='KLGCR_PAYMENT_JOEY_POLL_OFFSET';
 var offset=Number(properties.getProperty(cursorKey)||'0');
 var results=paymentJoeyApi_(config,{op:'poll',offset:offset});
 if(!results.items||!results.items.length){properties.setProperty(cursorKey,'0');return;}
 for(var i=0;i<results.items.length;i++){
  if(Date.now()>deadline)break;
  var job=results.items[i];
  var thread=Gmail.Users.Threads.get('me',job.forward_thread_id,{format:'full'});
  (thread.messages||[]).forEach(function(message){
   var p=message.payload||{},sender=paymentMailHeader_(p,'from'),replyTo=paymentMailHeader_(p,'in-reply-to');
   if(message.id===job.forward_gmail_id||paymentJoeyAddress_(sender)!==PAYMENT_JOEY_RECIPIENT||replyTo!==job.forward_rfc_id)return;
   var auth=paymentMailHeader_(p,'authentication-results');
   if((message.labelIds||[]).some(function(label){return ['SPAM','TRASH','DRAFT','SENT'].indexOf(label)>=0;}))return;
   var content=paymentJoeyContent_(message);
   // A plain-text reply is authoritative. Sanitize HTML-only content and still require an exact standalone decision.
   content.plain=paymentJoeyReplyText_(content);
   paymentJoeyApi_(config,{op:'reply',id:job.message_id,gmailId:message.id,threadId:message.threadId,inReplyTo:replyTo,sender:sender,authentication:auth,autoSubmitted:paymentMailHeader_(p,'auto-submitted'),body:content.plain.slice(0,60000),receivedAt:new Date(Number(message.internalDate)).toISOString()});
  });
  properties.setProperty(cursorKey,String(offset+i+1));
 }
 if(i===results.items.length&&results.items.length<25)properties.setProperty(cursorKey,'0');
}
function syncPaymentJoey_(config,deadline){
 var settings=paymentJoeyApi_(config,{op:'config'});
 if(!settings.enabled||settings.version!==1||settings.recipient!==PAYMENT_JOEY_RECIPIENT)return;
 paymentJoeyScan_(config,deadline);
 ['forward','notice'].forEach(function(kind){
  if(Date.now()>deadline)return;
  var result=paymentJoeyApi_(config,{op:'claim',kind:kind});
  if(result.job)paymentJoeyRunJob_(config,result.job);
 });
}
