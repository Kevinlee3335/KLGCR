// Add as a separate file to the existing response-sheet script. Keep onFormSubmit unchanged.
// Explicit OAuth scopes: existing spreadsheets + script.external_request + drive.readonly.
// The webhook secret stays in its existing Script Properties; no service-role key in Google.
function syncComplaintPhotos() {
  var lock=LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  var started=Date.now(), archived=0, failed=0;
  try {
    var props=PropertiesService.getScriptProperties();
    var secret=props.getProperty('KLGCR_WEBHOOK_SECRET');
    // The photo destination is fixed; do not depend on the legacy intake URL or forward the secret elsewhere.
    if (!secret) throw new Error('Existing form secret unavailable');
    var endpoint='https://klgcr-maintenance-system.vercel.app/api/google-form/complaint-photos';
    function request(body){
      return {url:endpoint,method:'post',contentType:'application/json',headers:{'x-klgcr-form-secret':secret},payload:JSON.stringify(body),muteHttpExceptions:true,followRedirects:false};
    }
    function decode(res){
      var status=res.getResponseCode();
      if(status<200||status>=300)throw new Error('Photo endpoint returned '+status);
      return JSON.parse(res.getContentText());
    }
    function call(body){var req=request(body),url=req.url;delete req.url;return decode(UrlFetchApp.fetch(url,req));}
    function report(item,code){
      call({action:'fail',complaintId:item.complaint_id,driveId:item.drive_id,code:code});
      failed++;
    }
    function imageMime(bytes){
      function at(n){return (bytes[n]+256)%256;}
      if(bytes.length<12)return '';
      if(at(0)===255&&at(1)===216&&at(2)===255)return 'image/jpeg';
      if([137,80,78,71,13,10,26,10].every(function(v,k){return at(k)===v;}))return 'image/png';
      if(at(0)===82&&at(1)===73&&at(2)===70&&at(3)===70&&at(8)===87&&at(9)===69&&at(10)===66&&at(11)===80)return 'image/webp';
      return '';
    }
    function sendBatch(group){
      // Bounded concurrent requests. Each immutable upload and finish still has its own exact ID and hash.
      var prepared=UrlFetchApp.fetchAll(group.map(function(g){return request(Object.assign({action:'prepare'},g.details));}));
      var uploads=[],finishes=[];
      group.forEach(function(g,i){
        try{
          var p=decode(prepared[i]);
          if(p.archived){archived++;return;}
          if(p.alreadyUploaded){finishes.push(g);return;}
          if(typeof p.uploadUrl!=='string'||!/^https:\/\/zmypsakuyqpctbusrkps\.supabase\.co\/storage\/v1\/object\/upload\/sign\/complaint-original-photos\//.test(p.uploadUrl))throw new Error('Unexpected upload destination');
          uploads.push({g:g,req:{url:p.uploadUrl,method:'put',contentType:g.details.mime,headers:{'x-upsert':'false','cache-control':'max-age=0'},payload:g.bytes,muteHttpExceptions:true,followRedirects:false}});
        }catch(e){report(g.item,'network_error');}
      });
      if(uploads.length){
        var responses=UrlFetchApp.fetchAll(uploads.map(function(u){return u.req;}));
        uploads.forEach(function(u,i){
          var code=responses[i].getResponseCode();
          if((code>=200&&code<300)||code===409)finishes.push(u.g);
          else report(u.g.item,'upload_failed');
        });
      }
      if(finishes.length){
        var results=UrlFetchApp.fetchAll(finishes.map(function(g){return request(Object.assign({action:'finish'},g.details));}));
        finishes.forEach(function(g,i){
          try{if(!decode(results[i]).archived)throw new Error('Photo not archived');archived++;}
          catch(e){report(g.item,'verification_failed');}
        });
      }
    }
    while(Date.now()-started<215000) {
      var queued=call({action:'list'}).items||[];
      if(!queued.length)break;
      var n=0;
      while(n<queued.length&&Date.now()-started<215000){
        var group=[],total=0;
        while(n<queued.length&&group.length<4&&Date.now()-started<215000){
          var item=queued[n],id=item.complaint_id,fileId=item.drive_id;
          if(!/^[a-f0-9-]{36}$/i.test(id)||!(/^[A-Za-z0-9_-]{20,80}$/).test(fileId))throw new Error('Invalid enrolled photo reference');
          var file,size,blob,bytes,mime,stage='drive_unavailable';
          try {
            // Never enumerate Drive or copy a file absent from the enrolled complaint queue.
            file=DriveApp.getFileById(fileId);size=file.getSize();
            if(size>26214400){report(item,'too_large');n++;continue;}
            // Do not hold more than 16 MiB of ordinary images in a group; large images run alone.
            if(group.length&&total+size>16777216)break;
            blob=file.getBlob();bytes=blob.getBytes();
            if(bytes.length>26214400){report(item,'too_large');n++;continue;}
            mime=imageMime(bytes);
            if(!mime){report(item,'unsupported_image');n++;continue;}
            var sha=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,bytes).map(function(b){return ('0'+((b+256)%256).toString(16)).slice(-2);}).join('');
            group.push({item:item,details:{complaintId:id,driveId:fileId,mime:mime,size:bytes.length,sha:sha},bytes:bytes});
            total+=bytes.length;n++;
          }catch(e){report(item,stage);n++;}
        }
        if(group.length)sendBatch(group);
      }
    }
  } finally {
    lock.releaseLock();
    console.log('Complaint photos: archived='+archived+', retry='+failed);
  }
}
