"use client";

import {useState} from "react";
import type {UtmspacePhoto} from "@/lib/utmspace-photos";
import styles from "./checkout-timeline.module.css";

const captions={
  original:"Original PDF report photo",
  completion:"Completion photo",
  cleaning:"Cleaning photo",
  painting:"Painting completion photo",
} as const;

function PhotoTile({photo}:{photo:UtmspacePhoto}) {
  const [failed,setFailed]=useState(false);
  const caption=photo.caption?.trim()||captions[photo.kind as keyof typeof captions];
  return <a href={photo.url} target="_blank" rel="noopener noreferrer" aria-label={caption+" (opens full-size photo in a new tab)"}>
    {/* Evidence URLs are scoped to the authenticated room, not public image URLs. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img loading="lazy" decoding="async" src={photo.url} alt={caption} referrerPolicy="no-referrer" onError={()=>setFailed(true)} onLoad={()=>setFailed(false)}/>
    <span>{caption}</span>
    {failed&&<span className="error" role="status">Photo could not be loaded. Open the full-size photo to try again.</span>}
  </a>;
}

function PhotoGroup({title,photos,emptyLabel}:{title:string;photos:UtmspacePhoto[];emptyLabel:string}) {
  return <section className={styles.evidenceGroup} aria-label={title}>
    <h4>{title}</h4>
    {photos.length===0 ? <p className="subtle">{emptyLabel}</p> : <div className="photo-grid">
      {photos.map(photo=><PhotoTile key={photo.id+photo.url} photo={photo}/>)}
    </div>}
  </section>;
}

export function CheckoutPhotoEvidence({photos}:{photos:UtmspacePhoto[]|null}) {
  return <section className="panel checkout-evidence" aria-labelledby="utmspace-checkout-photo-heading">
    <h3 id="utmspace-checkout-photo-heading">Photo evidence</h3>
    {photos===null ? <p className="error" role="alert">Unable to load room photos.</p> : <>
      <PhotoGroup title="Original PDF report photos" photos={photos.filter(p=>p.kind==="original")} emptyLabel="No original PDF report photos recorded for this room."/>
      <PhotoGroup title="Completion photos" photos={photos.filter(p=>p.kind==="completion"||p.kind==="cleaning"||p.kind==="painting")} emptyLabel="No completion photos recorded for this room."/>
    </>}
  </section>;
}
