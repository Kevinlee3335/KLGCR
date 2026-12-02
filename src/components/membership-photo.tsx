"use client";
import "./membership-photo.css";
import { Camera, UploadCloud, UserRound } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

export function MembershipPhoto({accessCard=false,studentCard=false}:{accessCard?:boolean;studentCard?:boolean}) {
 const card=accessCard||studentCard;
 const label=studentCard?"Student card photo":accessCard?"Access Card photo":"Personal photo";
 const sample=studentCard?"/images/utm-student-card-sample.webp":"/access-card-sample-v2.png";
 const id=useId();
 const input=useRef<HTMLInputElement>(null);
 const [photo,setPhoto]=useState<File|null>(null);
 const [error,setError]=useState("");
 const [busy,setBusy]=useState(false);
 const [preview,setPreview]=useState("");
 useEffect(()=>{if(!photo){setPreview("");return;}const url=URL.createObjectURL(photo);setPreview(url);return()=>URL.revokeObjectURL(url);},[photo]);
 function choose(camera:boolean){
  if(!input.current)return;
  if(camera)input.current.setAttribute("capture",card?"environment":"user");else input.current.removeAttribute("capture");
  input.current.click();
 }
 async function prepare(file:File){
  if(!input.current)return;
  setError("");setBusy(true);input.current.setCustomValidity("Please wait for your photo to finish preparing.");
  try{
   if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>20*1024*1024)throw new Error("Choose a JPG, PNG or WebP photo up to 20 MB.");
   const url=URL.createObjectURL(file);
   let image:HTMLImageElement;
   try{image=await new Promise<HTMLImageElement>((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error("This photo could not be opened. Choose a JPG or PNG photo."));img.src=url;});}finally{URL.revokeObjectURL(url);}
   const scale=Math.min(1,1000/Math.max(image.width,image.height));
   const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
   const context=canvas.getContext("2d");if(!context)throw new Error("Unable to prepare your photo. Please try another browser.");
   context.fillStyle="#ffffff";context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);
   const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error("Unable to prepare your photo.")),"image/jpeg",0.82));
   if(blob.size>1024*1024)throw new Error("Please choose a smaller photo.");
   const normalized=new File([blob],studentCard?"student-card.jpg":accessCard?"access-card.jpg":"personal-photo.jpg",{type:"image/jpeg"});
   const files=new DataTransfer();files.items.add(normalized);input.current.files=files.files;input.current.setCustomValidity("");setPhoto(normalized);
  }catch(cause){input.current.value="";input.current.setCustomValidity("");setPhoto(null);setError(cause instanceof Error?cause.message:"Unable to prepare your photo.");}
  finally{setBusy(false);}
 }
 return <section className={`${card?"wide membership-photo-field receipt-field":"membership-photo-field receipt-field"}${studentCard?" student-card-photo-field":""}`} aria-labelledby={id+"-label"} style={{position:"relative",...(card?{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,260px),1fr))",gap:16}: {})}}>
  <strong style={card?{gridColumn:"1/-1"}:undefined} id={id+"-label"}>{label}</strong>
  <div className={card?"access-card-upload-layout":"personal-photo-layout"}>
  <div className="receipt-upload" style={{marginTop:8,display:"flex",flexWrap:"wrap",gap:10,alignSelf:"start",minHeight:150}}>
   {preview?<img src={preview} alt={`Your selected ${label.toLowerCase()}`} style={{width:64,height:80,objectFit:"cover",borderRadius:12}}/>:<UserRound size={30} aria-hidden="true"/>}
   <div className="receipt-upload-copy"><strong>{busy?"Preparing photo…":photo?(studentCard?"Student card added":accessCard?"Access Card added":"Personal photo added"):(studentCard?"Upload your student card":accessCard?"Upload a clear Access Card photo":"Add your personal photo")}</strong><small>{studentCard?"Show your name, student number and university clearly.":accessCard?"Keep the entire code at the bottom clearly visible. You may cover your password.":"Take a photo or upload one from your device."}</small>
    <div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:10}}>
     <button type="button" className="button secondary" disabled={busy} onClick={()=>choose(true)}><Camera size={18} aria-hidden="true"/> Take photo</button>
     <button type="button" className="button secondary" disabled={busy} onClick={()=>choose(false)}><UploadCloud size={18} aria-hidden="true"/> Upload photo</button>
    </div>
   </div>
  </div>
  {!card && <aside className="personal-photo-examples" aria-label="Personal photo examples"><strong>Photo examples</strong><div className="personal-photo-example-pair">{["male","female"].map(gender=><figure key={gender}><img src={`/personal-photo-example-${gender}-v3.jpg`} alt={`AI-generated ${gender} headshot showing a clear front-facing personal photo`} width={240} height={320}/><figcaption>{gender==="male"?"Male":"Female"}</figcaption></figure>)}</div><small>AI-generated examples only. Do not upload these photos.</small></aside>}
  </div>
  <input ref={input} id={id} name={studentCard?"student_card":accessCard?"access_card":"personal_photo"} type="file" accept="image/jpeg,image/png,image/webp" required aria-label={label} aria-describedby={id+"-help"} style={{position:"absolute",width:1,height:1,opacity:0,bottom:0,left:0}} onChange={event=>{const file=event.currentTarget.files?.[0];if(file)void prepare(file);}}/>
  {card&&<figure style={{margin:"16px 0 0",maxWidth:360}}><a href={sample} target="_blank" rel="noreferrer"><img src={sample} alt={studentCard?"UTM student card sample for Alex Tan with fictional details and SAMPLE watermark":"Access Card sample with password covered and bottom activation code clearly visible"} style={{width:"100%",borderRadius:12,border:"1px solid #e5dcc8"}}/></a><figcaption style={{fontSize:14,marginTop:8}}>{studentCard?"UTM / Alex Tan · Sample only. Click to enlarge; upload your own student card.":"Sample · Click to enlarge. Photograph your own card with the bottom code in focus."}</figcaption></figure>}
  <small style={card?{gridColumn:"1/-1"}:undefined} id={id+"-help"}>{studentCard?"Required for Non-residence members. JPG, PNG or WebP; photos are prepared automatically. Upload your own student card, not this sample.":accessCard?"Required for Residence tenants. Management needs the bottom code to activate your card.":"Upload a clear, recent photo of yourself with your full face visible. Admin may reject your registration if you do not upload your own photo."}</small>

  {error&&<p className="error" role="alert">{error}</p>}
 </section>;
}
