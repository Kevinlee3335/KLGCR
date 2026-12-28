// Add as a separate file to the existing response-sheet script. Keep onFormSubmit unchanged.
// Explicit OAuth scopes: existing spreadsheets + script.external_request + drive.readonly.
// The webhook secret stays in its existing Script Properties; no service-role key in Google.
function syncComplaintPhotos() {
  var lock=LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  var started=Date.now(), archived=0, failed=0;
  try {
    var props=PropertiesService.getScriptProperties();
    var original=props.getProperty('KLGCR_WEBHOOK_URL');
    var secret=props.getProperty('KLGCR_WEBHOOK_SECRET');
    if (original!=='https://klgcr-maintenance-system.vercel.app/api/google-form/webhook'||!secret) throw new Error('Existing form configuration unavailable');
    var endpoint='https://klgcr-maintenance-system.vercel.app/api/google-form/complaint-photos';
    function call(body) {
      var res=UrlFetchApp.fetch(endpoint,{method:'post',contentType:'application/json',headers:{'x-klgcr-form-secret':secret},payload:JSON.stringify(body),muteHttpExceptions:true,followRedirects:false});
      var status=res.getResponseCode();
      if(status<200||status>=300)throw new Error('Photo endpoint returned '+status);
      return JSON.parse(res.getContentText());
    }
    function report(item,code){
      call({action:'fail',complaintId:item.complaint_id,driveId:item.drive_id,code:code});
      failed++;
    }
    while(Date.now()-started<230000) {
      var queued=call({action:'list'}).items||[];
      if(!queued.length)break;
      var stop=false;
      for(var n=0;n<queued.length;n++){
        if(Date.now()-started>=230000){stop=true;break;}
        var item=queued[n],id=item.complaint_id,fileId=item.drive_id;
        if(!/^[a-f0-9-]{36}$/i.test(id)||!(/^[A-Za-z0-9_-]{20,80}$/).test(fileId))throw new Error('Invalid enrolled photo reference');
        var file,bytes,mime,stage='drive_unavailable';
        try {
          // Read only the exact file IDs returned for existing enrolled complaint rows.
          file=DriveApp.getFileById(fileId);
          if(file.getSize()>26214400){report(item,'too_large');continue;}
          var blob=file.getBlob();
          mime=blob.getContentType();
          if(['image/jpeg','image/png','image/webp'].indexOf(mime)===-1){report(item,'unsupported_image');continue;}
          bytes=blob.getBytes();
          if(bytes.length>26214400){report(item,'too_large');continue;}
          var sha=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,bytes).map(function(b){return ('0'+((b+256)%256).toString(16)).slice(-2);}).join('');
          var details={complaintId:id,driveId:fileId,mime:mime,size:bytes.length,sha:sha};
          stage='network_error';
          var prepare=call(Object.assign({action:'prepare'},details));
          if(prepare.archived){archived++;continue;}
          if(!prepare.alreadyUploaded){
            var uploadUrl=prepare.uploadUrl;
            if(typeof uploadUrl!=='string'||!/^https:\/\/zmypsakuyqpctbusrkps\.supabase\.co\/storage\/v1\/object\/upload\/sign\/complaint-original-photos\//.test(uploadUrl))throw new Error('Unexpected upload destination');
            stage='upload_failed';
            var upload=UrlFetchApp.fetch(uploadUrl,{method:'put',contentType:mime,headers:{'x-upsert':'false','cache-control':'max-age=0'},payload:bytes,muteHttpExceptions:true,followRedirects:false});
            var uploadStatus=upload.getResponseCode();
            // A prior upload may have succeeded; the server verifies bytes during finish.
            if((uploadStatus<200||uploadStatus>=300)&&uploadStatus!==409)throw new Error('Photo upload failed');
          }
          stage='verification_failed';
          var result=call(Object.assign({action:'finish'},details));
          if(!result.archived)throw new Error('Photo not archived');
          archived++;
        }catch(e){report(item,stage);}
      }
      if(stop)break;
    }
  } finally {
    lock.releaseLock();
    console.log('Complaint photos: archived='+archived+', retry='+failed);
  }
}
