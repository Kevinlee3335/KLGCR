'use client';

import {useEffect,useRef,useState} from 'react';
import type {PDFDocumentLoadingTask,PDFDocumentProxy,PDFPageProxy,RenderTask} from 'pdfjs-dist';
import styles from './payment-evidence-preview.module.css';

type Props={sourceUrl:string;fileName:string;title?:string;description?:string};
const fetchTimeoutMs=240_000;

/** A same-origin, locally rendered preview also works when a browser/PWA has no PDF plug-in. */
export function PaymentEvidencePreview(props:Props){
 // A different report must never display the previous report's pages or download.
 return <Preview key={props.sourceUrl} {...props}/>;
}

function Preview({sourceUrl,fileName,title='Receipts & payment proofs',description}:Props){
 const [attempt,setAttempt]=useState(0),[document,setDocument]=useState<PDFDocumentProxy|null>(null);
 const [downloadUrl,setDownloadUrl]=useState(''),[preparing,setPreparing]=useState(true);
 const [error,setError]=useState(''),[pageNumber,setPageNumber]=useState(1),[pageBusy,setPageBusy]=useState(false);
 const [width,setWidth]=useState(700);
 const container=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null),renderTask=useRef<RenderTask|null>(null);

 useEffect(()=>{
  const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(entries=>{
   const next=entries[0]?.contentRect.width;
   if(next&&Number.isFinite(next))setWidth(Math.max(1,Math.min(1200,Math.floor(next))));
  });
  if(container.current){
   const initial=container.current.getBoundingClientRect().width;
   if(initial>0)setWidth(Math.min(1200,Math.floor(initial)));
   observer?.observe(container.current);
  }
  return()=>observer?.disconnect();
 },[]);

 useEffect(()=>{
  const controller=new AbortController();let active=true,timedOut=false;
  let objectUrl='',loadingTask:PDFDocumentLoadingTask|undefined;
  setPreparing(true);setError('');setDownloadUrl('');setDocument(null);setPageNumber(1);
  const timer=setTimeout(()=>{timedOut=true;controller.abort();},fetchTimeoutMs);
  async function prepare(){
   try{
    const url=new URL(sourceUrl,window.location.href);
    if(url.origin!==window.location.origin||!['https:','http:'].includes(url.protocol))throw Error();
    const response=await fetch(url.href,{cache:'no-store',credentials:'same-origin',signal:controller.signal});
    if(!response.ok||!response.headers.get('content-type')?.toLowerCase().includes('application/pdf'))throw Error();
    const bytes=await response.arrayBuffer();
    if(new TextDecoder().decode(new Uint8Array(bytes,0,Math.min(5,bytes.byteLength)))!=='%PDF-')throw Error();
    if(!active)return;
    if(controller.signal.aborted)throw Error();
    clearTimeout(timer);
    objectUrl=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
    setDownloadUrl(objectUrl);
    // Import only in the browser. No private payment file is sent to an outside viewer.
    const pdfjs=await import('pdfjs-dist');
    if(!active)return;
    pdfjs.GlobalWorkerOptions.workerSrc='/pdfjs/pdf.worker.min.mjs?v=5.4.296';
    loadingTask=pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:true});
    const ready=await loadingTask.promise;
    if(!active)return;
    if(!ready.numPages)throw Error();
    setDocument(ready);
   }catch{
    if(active)setError(objectUrl?'The PDF is ready to download, but its on-screen preview could not be opened. Please download the PDF or retry.':timedOut?'Preparing the PDF took too long. Please retry.':`Unable to prepare this PDF. Please retry or check the saved ${title==='Receipts & payment proofs'?'receipts and payment proofs':'invoice pack'}.`);
   }finally{
    clearTimeout(timer);
    if(active)setPreparing(false);
   }
  }
  void prepare();
  return()=>{
   active=false;clearTimeout(timer);controller.abort();renderTask.current?.cancel();
   if(loadingTask)void loadingTask.destroy().catch(()=>{});
   if(objectUrl)URL.revokeObjectURL(objectUrl);
  };
 },[sourceUrl,attempt,title]);

 useEffect(()=>{
  if(!document||!canvas.current)return;
  let active=true,page:PDFPageProxy|undefined,task:RenderTask|undefined;
  const target=canvas.current;
  target.width=0;target.height=0;setPageBusy(true);setError('');
  async function draw(){
   try{
    page=await document!.getPage(pageNumber);
    if(!active){page.cleanup();return;}
    const base=page.getViewport({scale:1}),viewport=page.getViewport({scale:width/base.width});
    const ratio=Math.min(2,window.devicePixelRatio||1),context=target.getContext('2d');
    if(!context)throw Error();
    target.width=Math.ceil(viewport.width*ratio);target.height=Math.ceil(viewport.height*ratio);
    target.style.width=`${viewport.width}px`;target.style.height=`${viewport.height}px`;
    task=page.render({canvas:target,canvasContext:context,viewport,transform:ratio===1?undefined:[ratio,0,0,ratio,0,0],background:'#ffffff'});
    renderTask.current=task;
    await task.promise;
   }catch{
    if(active)setError('This page could not be displayed. The complete PDF is still available to download. Please retry to reload the preview.');
   }finally{if(active)setPageBusy(false);}
  }
  void draw();
  return()=>{
   active=false;task?.cancel();
   if(renderTask.current===task)renderTask.current=null;
   if(task)void task.promise.catch(()=>{}).then(()=>page?.cleanup());
   else page?.cleanup();
  };
 },[document,pageNumber,width]);

 return <section className={styles.preview} aria-label={title==='Receipts & payment proofs'?'Receipts and payment proofs preview':`${title} preview`}>
  <div className={styles.toolbar}>
   <div className={styles.status} role="status" aria-live="polite">
    {preparing?<><strong>Opening {title==='Receipts & payment proofs'?'receipts & payment proofs':title}…</strong><span>Updated monthly documents may need a moment to prepare.</span></>:document?<strong>{document.numPages} pages · {title}</strong>:downloadUrl?<strong>PDF ready to download</strong>:<strong>PDF could not be prepared</strong>}
   </div>
   {downloadUrl&&<a className="button secondary" href={downloadUrl} download={fileName}>Download PDF</a>}
  </div>
  {error&&<div className={styles.error} role="alert"><p>{error}</p><button className="button secondary" type="button" onClick={()=>setAttempt(value=>value+1)}>Retry PDF</button></div>}
  {document&&<nav className={styles.navigation} aria-label="PDF page controls">
   <button className="button secondary" type="button" disabled={pageNumber<=1} onClick={()=>setPageNumber(value=>value-1)}>Previous page</button>
   <span aria-live="polite">Page {pageNumber} of {document.numPages}</span>
   <button className="button secondary" type="button" disabled={pageNumber>=document.numPages} onClick={()=>setPageNumber(value=>value+1)}>Next page</button>
  </nav>}
  <div ref={container} className={styles.page} aria-busy={preparing||pageBusy}>
   {pageBusy&&<p className={styles.pageStatus} role="status">Displaying page {pageNumber}…</p>}
   {document&&<canvas ref={canvas} className={styles.canvas} role="img" aria-label={`PDF page ${pageNumber} of ${document.numPages}`}/>}
  </div>
  <p className={styles.note}>{description||'The receipt and payment proof appear directly on each payment page. Any extra pages from an original document follow it. Previewing or downloading does not send email.'}</p>
 </section>;
}
