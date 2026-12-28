"use client";
/* eslint-disable @next/next/no-img-element */
import { useId,useRef,useState } from "react";
import styles from "./complaint-photo-gallery.module.css";
type Props={urls:readonly string[];heading?:string;hasSource?:boolean;emptyText?:string};
function PhotoTile({url,index,onOpen}:{url:string;index:number;onOpen:()=>void}){
  const [failed,setFailed]=useState(false);
  if(failed)return <div className={styles.unavailable} role="status">Photo temporarily unavailable. Please refresh later.</div>;
  return <button type="button" className={styles.tile} aria-label={`Enlarge photo ${index+1}`} onClick={onOpen}><img src={url} width={280} height={210} alt={`Complaint photo ${index+1}`} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={()=>setFailed(true)}/><span>View photo</span></button>;
}
export function ComplaintPhotoGallery({urls,heading="Complaint photos",hasSource=false,emptyText}:Props){
  const headingId=useId();
  const dialog=useRef<HTMLDialogElement>(null);
  const [selected,setSelected]=useState<string|null>(null);
  const [zoom,setZoom]=useState(1);
  const open=(url:string)=>{setSelected(url);setZoom(1);dialog.current?.showModal();};
  return <section className="panel" aria-labelledby={headingId} style={{marginBottom:18}}><h3 id={headingId}>{heading}</h3>{urls.length?<div className={styles.gallery}>{urls.map((url,index)=><PhotoTile key={url} url={url} index={index} onOpen={()=>open(url)}/>)}</div>:<p className="subtle">{emptyText||(hasSource?"Photo is awaiting synchronization or is unavailable.":"No photo attached to this complaint.")}</p>}
    {urls.length>0&&<dialog ref={dialog} className={styles.dialog} aria-label={heading} onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}} onClose={()=>setSelected(null)}><div className={styles.toolbar}><strong>{heading}</strong><div><button type="button" className="button secondary" aria-label="Zoom out" disabled={zoom<=1} onClick={()=>setZoom(v=>Math.max(1,v-.5))}>−</button><button type="button" className="button secondary" aria-label="Zoom in" disabled={zoom>=4} onClick={()=>setZoom(v=>Math.min(4,v+.5))}>+</button><button type="button" className="button" onClick={()=>dialog.current?.close()}>Close</button></div></div><div className={styles.viewer}>{selected&&<img src={selected} alt="Full-size complaint photo" referrerPolicy="no-referrer" style={{width:`${zoom*100}%`,maxWidth:zoom===1?"100%":"none"}}/>}</div></dialog>}
  </section>;
}
