/* KLGCR supplier archive. Gmail read + approved acknowledgement replies only. No delete/label operations.
 * Add Script Properties: KLGCR_ARCHIVE_TOKEN and KLGCR_ARCHIVE_ORIGIN.
 * Install appsscript.json from the accompanying manifest before running install().
 */
var ARCHIVE_ACCOUNT = 'klgresidenceenquiry@gmail.com';
var ARCHIVE_START = Math.floor(new Date('2023-01-01T00:00:00+08:00').getTime()/1000);
function install() {
  var profile = Gmail.Users.getProfile('me');
  if (profile.emailAddress.toLowerCase() !== ARCHIVE_ACCOUNT) throw new Error('Use '+ARCHIVE_ACCOUNT+' to install this script.');
  archiveConfig_();
  // Run once first. Authorization or connectivity errors must surface before scheduling.
  syncSupplierMail();
  if (!ScriptApp.getProjectTriggers().some(function(t){return t.getHandlerFunction()==='syncSupplierMail';})) {
    ScriptApp.newTrigger('syncSupplierMail').timeBased().everyMinutes(5).create();
  }
}
function archiveConfig_() {
  var p=PropertiesService.getScriptProperties();
  var origin=p.getProperty('KLGCR_ARCHIVE_ORIGIN');
  var token=p.getProperty('KLGCR_ARCHIVE_TOKEN');
  if (!/^https:\/\/klgcr-maintenance-system(?:-[a-z0-9-]+)?\.vercel\.app$/.test(origin || '') || !/^[a-f0-9]{64}$/.test(token || '')) throw new Error('Set KLGCR_ARCHIVE_ORIGIN and KLGCR_ARCHIVE_TOKEN in Script Properties.');
  return {url:origin+'/api/supplier-mail/ingest',token:token};
}
function archivePost_(data) {
  var config=archiveConfig_();
  var response=UrlFetchApp.fetch(config.url,{method:'post',contentType:'application/json',headers:{Authorization:'Bearer '+config.token},payload:JSON.stringify(data),muteHttpExceptions:true,followRedirects:false});
  if (response.getResponseCode()!==200) throw new Error('Archive HTTP '+response.getResponseCode()+'. Cursor retained; check KLGCR configuration.');
  return JSON.parse(response.getContentText());
}
function archiveSenderRules_() {
  var senders=archivePost_({op:'config',mailbox:ARCHIVE_ACCOUNT}).senders;
  if (!Array.isArray(senders) || !senders.length || !senders.every(function(sender) {
    return typeof sender==='string' && (sender==='sigmamy.com' || /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(sender));
  })) throw new Error('Invalid supplier sender configuration.');
  return Array.from(new Set(senders)).sort();
}
function syncSupplierMail() {
  var lock=LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    if (Gmail.Users.getProfile('me').emailAddress.toLowerCase()!==ARCHIVE_ACCOUNT) throw new Error('Incorrect Gmail account.');
    var properties=PropertiesService.getScriptProperties(),now=Math.floor(Date.now()/1000),deadline=Date.now()+230000;
    // The queued reply worker is independent of the archive cursor. No external
    // message is sent merely by importing or reading a message.
    try { archiveAcknowledgement_(); } catch(error) { console.log('Supplier acknowledgement worker requires review.'); }
    var senders=archiveSenderRules_(),scope=senders.join(',');
    if (properties.getProperty('ARCHIVE_SENDER_SCOPE')!==scope) {
      // Gmail page tokens are scoped to the search query. Keep the live time window.
      properties.deleteProperty('LIVE_PAGE');
      properties.deleteProperty('BACKFILL_PAGE');
      properties.deleteProperty('BACKFILL_DONE');
      properties.deleteProperty('BACKFILL_END');
      properties.setProperty('ARCHIVE_SENDER_SCOPE',scope);
    }
    if (!properties.getProperty('BACKFILL_END')) properties.setProperty('BACKFILL_END',String(now));
    // Keep new mail flowing while the historical import runs over multiple executions.
    if (!properties.getProperty('LIVE_END')) {
      properties.setProperty('LIVE_START',String(Math.max(ARCHIVE_START,Number(properties.getProperty('LIVE_THROUGH') || now-86400)-86400)));
      properties.setProperty('LIVE_END',String(now));
    }
    if (!archivePage_('LIVE',Number(properties.getProperty('LIVE_START')),Number(properties.getProperty('LIVE_END')),deadline,senders)) return;
    while (Date.now()<deadline && properties.getProperty('BACKFILL_DONE')!=='true') {
      if (!archivePage_('BACKFILL',ARCHIVE_START,Number(properties.getProperty('BACKFILL_END')),deadline,senders)) return;
    }
    archivePost_({op:'heartbeat',mailbox:ARCHIVE_ACCOUNT});
  } finally {lock.releaseLock();}
}
function archivePage_(kind,start,end,deadline,senders) {
  var props=PropertiesService.getScriptProperties();
  var query='after:'+(start-1)+' before:'+end+' {from:'+senders.join(' from:')+'} -in:trash -in:spam';
  var options={q:query,maxResults:10},page=props.getProperty(kind+'_PAGE');
  if(page) options.pageToken=page;
  var result;
  try {result=Gmail.Users.Messages.list('me',options);} catch(error) {
    // A failed/expired page token is replayed from the first page; server-side deduplication is safe.
    if(page) props.deleteProperty(kind+'_PAGE');
    throw error;
  }
  var messages=result.messages || [];
  for(var n=0;n<messages.length;n++) {
    if(Date.now()>deadline) return false; // Replay the current page next time if interrupted.
    archiveMessage_(messages[n].id,senders);
  }
  if(result.nextPageToken) props.setProperty(kind+'_PAGE',result.nextPageToken);
  else {
    props.deleteProperty(kind+'_PAGE');
    if(kind==='BACKFILL') props.setProperty('BACKFILL_DONE','true');
    else {props.setProperty('LIVE_THROUGH',String(end));props.deleteProperty('LIVE_END');props.deleteProperty('LIVE_START');}
  }
  console.log(kind+': processed '+messages.length+' messages. More pages: '+Boolean(result.nextPageToken));
  return true;
}
function archiveMessage_(id,senders) {
  var message=Gmail.Users.Messages.get('me',id,{format:'full'}),payload=message.payload || {};
  var headers=payload.headers || [];
  function header(name) {return (headers.find(function(h){return h.name.toLowerCase()===name;}) || {}).value || '';}
  var sender=header('from'),match=sender.match(/^[^<>]*<([^<>]+)>\s*$/),address=(match?match[1]:sender).trim().toLowerCase();
  var receivedAt=Number(message.internalDate);
  if (/[\r\n]/.test(sender) || !/^[^@\s<>]+@[^@\s<>]+$/.test(address) || !Number.isFinite(receivedAt) || receivedAt<ARCHIVE_START*1000) return;
  if (!senders.some(function(rule) {return rule.indexOf('@')===-1?address.endsWith('@'+rule):address===rule;})) return;
  var text=[],files=[];
  function walk(part) {
    var body=part.body || {};
    if(part.mimeType==='text/plain' && !part.filename && body.data) text.push(Utilities.newBlob(decodeGmailData_(body.data)).getDataAsString());
    if(part.filename && /\.pdf$/i.test(part.filename)) files.push(part);
    (part.parts || []).forEach(walk);
  }
  walk(payload);
  archivePost_({op:'message',mailbox:ARCHIVE_ACCOUNT,id:id,sender:sender,subject:header('subject').slice(0,2000),body:(text.join('\n') || message.snippet || '').slice(0,60000),receivedAt:new Date(receivedAt).toISOString()});
  files.forEach(function(part){
    var filename=part.filename.slice(0,255),partId=part.partId || '0',body=part.body || {};
    if(body.size>52428800) {archivePost_({op:'issue',id:id,partId:partId,filename:filename,issue:'PDF exceeds 50 MB. Open the original email to download.'});return;}
    var data=body.data;
    if(body.attachmentId) {
      var attachmentResponse = UrlFetchApp.fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/' + encodeURIComponent(id) + '/attachments/' + encodeURIComponent(body.attachmentId), {headers:{Authorization:'Bearer ' + ScriptApp.getOAuthToken()},muteHttpExceptions:true});
      if(attachmentResponse.getResponseCode() !== 200) throw new Error('Gmail attachment HTTP ' + attachmentResponse.getResponseCode() + '; cursor retained.');
      data = JSON.parse(attachmentResponse.getContentText()).data;
    }
    if(!data) throw new Error('PDF attachment content is missing; cursor retained.');
    var bytes=decodeGmailData_(data);
    if(!bytes.length || Utilities.newBlob(bytes.slice(0,1024)).getDataAsString().indexOf('%PDF-')<0) {archivePost_({op:'issue',id:id,partId:partId,filename:filename,issue:'Attachment is not a valid PDF. Open the original email to check.'});return;}
    var hash=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,bytes).map(function(b){return ('0'+((b+256)%256).toString(16)).slice(-2);}).join('');
    var file={partId:partId,filename:filename,hash:hash,size:bytes.length,useSubjectHint:files.length===1};
    var prepared=archivePost_({op:'prepare',id:id,file:file});
    if(prepared.done) return;
    if(prepared.uploadUrl) {
      var upload=UrlFetchApp.fetch(prepared.uploadUrl,{method:'put',contentType:'application/pdf',payload:bytes,muteHttpExceptions:true,followRedirects:false});
      if(upload.getResponseCode()<200 || upload.getResponseCode()>=300) throw new Error('PDF upload failed; cursor retained.');
    }
    archivePost_({op:'complete',id:id,file:file});
  });
}

function decodeGmailData_(data) {
  if (Array.isArray(data)) return data;
  var encoded = String(data).replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/');
  while (encoded.length % 4) encoded += '=';
  return Utilities.base64Decode(encoded);
}


function archiveAcknowledgementAddress_(sender) {
  if(typeof sender!=='string'||/[\r\n]/.test(sender))return '';
  var match=sender.match(/^[^<>]*<([^<>]+)>\s*$/),address=(match?match[1]:sender).trim().toLowerCase();
  return /^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(address)&&address.length<=254?address:'';
}
function archiveAcknowledgementMime_(job,message) {
  var headers=(message.payload||{}).headers||[];
  function header(name){return (headers.find(function(h){return h.name.toLowerCase()===name;})||{}).value||'';}
  var from=archiveAcknowledgementAddress_(header('from')),replyTo=header('reply-to');
  var originalId=header('message-id').trim();
  if(!from||from!==job.recipient||(replyTo&&archiveAcknowledgementAddress_(replyTo)!==from)||
     !/^<[^<>\s\r\n]{1,300}>$/.test(originalId)||!message.threadId||
     /^auto-replied$/i.test(header('auto-submitted'))||/^(bulk|list|junk)$/i.test(header('precedence'))||
     (message.labelIds||[]).some(function(l){return l==='SPAM'||l==='TRASH'||l==='SENT';})) return null;
  var subject=header('subject')||'(No subject)';
  if(/[\r\n]/.test(subject)||subject.length>2000)return null;
  if(!/^re:\s*/i.test(subject))subject='Re: '+subject;
  var references=(header('references').match(/<[^<>\s\r\n]{1,300}>/g)||[]).slice(-8);
  if(references.indexOf(originalId)===-1)references.push(originalId);
  var boundary='klgcr_ack_'+job.id;
  function b64(value){return Utilities.base64Encode(value,Utilities.Charset.UTF_8);}
  function wrap(value){return b64(value).match(/.{1,76}/g).join('\r\n');}
  // Fold encoded words at Unicode code-point boundaries, under RFC header limits.
  var words=[],part='';
  Array.from(subject).forEach(function(c){if(b64(part+c).length>60&&part){words.push('=?UTF-8?B?'+b64(part)+'?=');part='';}part+=c;});
  if(part)words.push('=?UTF-8?B?'+b64(part)+'?=');
  // Use the original Gmail thread and RFC message identity, not a guessed subject.
  var lines=[
    'From: KLG Campus Residence <'+ARCHIVE_ACCOUNT+'>','To: '+from,
    'Subject: '+words.join('\r\n '),
    'In-Reply-To: '+originalId,'References: '+references.join('\r\n '),
    'Message-ID: <klgcr-ack-'+job.id+'@klgresidence.com>',
    'Auto-Submitted: auto-replied','MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="'+boundary+'"','',
    '--'+boundary,'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',wrap(job.text),
    '--'+boundary,'Content-Type: text/html; charset=UTF-8','Content-Transfer-Encoding: base64','',wrap(job.html),
    '--'+boundary+'--',''
  ];
  return {raw:Utilities.base64EncodeWebSafe(lines.join('\r\n'),Utilities.Charset.UTF_8),threadId:message.threadId};
}
function archiveAcknowledgement_() {
  var job=archivePost_({op:'reply-claim',mailbox:ARCHIVE_ACCOUNT}).job;
  if(!job){console.log('Supplier acknowledgement queue checked: no pending reply.');return;}
  var result={op:'reply-result',mailbox:ARCHIVE_ACCOUNT,id:job.id,claimToken:job.claimToken,status:'blocked'};
  var began=false;
  try {
    var message=Gmail.Users.Messages.get('me',job.id,{format:'metadata',metadataHeaders:['From','Reply-To','Subject','Message-ID','References','Auto-Submitted','Precedence']});
    var mime=archiveAcknowledgementMime_(job,message);
    if(mime) {
      // Never resend this claim automatically if the API response is uncertain.
      began=true;
      var sent=Gmail.Users.Messages.send(mime,'me');
      if(sent&&sent.id&&sent.threadId===message.threadId){result.status='sent';result.gmailId=sent.id;}
      else result.status='uncertain';
    }
  } catch(error){result.status=began?'uncertain':'blocked';}
  // The persisted claim survives a failed status callback; no blind resend.
  archivePost_(result);
  console.log('Supplier acknowledgement result recorded: '+result.status);
}
