import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import {PDFDocument} from 'pdf-lib';
import {validBillingApproval} from './billing-approval';
import {buildBillingPrintHtml} from './billing-print-template';
import type {BillingSnapshot} from './billing-preview';
import type {createAdminClient} from './supabase/admin';

const maxBytes=11_000_000;
export async function validateBillingPdf(bytes:Buffer,minimumPages:number){
 if(!bytes.subarray(0,5).equals(Buffer.from('%PDF-'))||bytes.length>maxBytes)throw Error('Invalid or oversized approved invoice PDF.');
 const pdf=await PDFDocument.load(bytes,{updateMetadata:false});
 if(pdf.getPageCount()<minimumPages)throw Error('The approved invoice PDF is incomplete.');
 return bytes;
}

/** Print the existing approved A4 template, with no network or script execution. */
export async function renderApprovedBillingPdf(snapshot:BillingSnapshot):Promise<Buffer>{
 if(!validBillingApproval(snapshot.approval)||!snapshot.lines.length)throw Error('James approval and invoice entries are required.');
 const letterhead=await readFile(join(process.cwd(),'public/billing/receipt-letterhead.png'));
 let html=buildBillingPrintHtml(snapshot,'/billing/logo.jpg');
 html=html.replaceAll('/billing/receipt-letterhead.png','data:image/png;base64,'+letterhead.toString('base64'));
 // Match the original Times/Arial layout even in the minimal serverless image.
 const fontFiles=['LiberationSerif-Regular.ttf','LiberationSerif-Bold.ttf','LiberationSans-Regular.ttf','LiberationSans-Bold.ttf'];
 const fonts=await Promise.all(fontFiles.map(name=>readFile(join(process.cwd(),name.startsWith('LiberationSerif')?'src/lib/billing-fonts':'node_modules/pdfjs-dist/standard_fonts',name))));
 const css=fonts.map((font,i)=>`@font-face{font-family:'${i<2?'Times New Roman':'Arial'}';font-weight:${i%2?'bold':'normal'};src:url(data:font/ttf;base64,${font.toString('base64')})}`).join('');
 html=html.replace('</style>',css+'</style>');
 const browser=await puppeteer.launch({args:chromium.args,executablePath:await chromium.executablePath(),headless:true,timeout:20000});
 try{
  const page=await browser.newPage();
  await page.setJavaScriptEnabled(false);
  await page.setRequestInterception(true);
  page.on('request',request=>{void (/^data:/.test(request.url())?request.continue():request.abort());});
  await page.setContent(html,{waitUntil:'load',timeout:20000});
  await page.emulateMediaType('print');
  await page.bringToFront();
  await page.evaluate(async()=>{
   await document.fonts.ready;
   const sources=[...document.querySelectorAll('img')].map(image=>image.src)
    .concat([...document.querySelectorAll('svg image')].map(image=>image.getAttribute('href')||image.getAttribute('xlink:href')||''));
   await Promise.all(sources.map(async source=>{
    if(!/^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(source))throw Error('An invoice image is not embedded.');
    const image=new Image();image.src=source;
    try{await image.decode();}catch{throw Error('An invoice image could not be decoded.');}
   }));
   if([...document.images].some(image=>!image.complete||!image.naturalWidth))throw Error('An invoice image is missing.');
  });
  return validateBillingPdf(Buffer.from(await page.pdf({format:'A4',preferCSSPageSize:true,printBackground:true,timeout:20000})),snapshot.lines.length);
 }finally{await browser.close();}
}

/** Persist before delivery. Retries and concurrent workers reuse immutable winning bytes. */
export async function approvedBillingPdf(db:ReturnType<typeof createAdminClient>,runId:string,snapshot:BillingSnapshot){
 const hash=createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
 const path=`approved-packs/${runId}/pdf-v1-${hash}.pdf`;
 const storage=db.storage.from('billing-customer-invoices');
 const read=await storage.download(path);
 if(!read.error&&read.data)return validateBillingPdf(Buffer.from(await read.data.arrayBuffer()),snapshot.lines.length);
 if(read.error&&String(read.error.statusCode)!=='404'&&!/not found|not_found/i.test(read.error.message))throw Error('Unable to read archived approved invoice PDF.');
 const bytes=await renderApprovedBillingPdf(snapshot);
 const saved=await storage.upload(path,bytes,{contentType:'application/pdf',upsert:false});
 if(saved.error){
  const winner=await storage.download(path);
  if(winner.error||!winner.data)throw Error('Unable to archive approved invoice PDF.');
  return validateBillingPdf(Buffer.from(await winner.data.arrayBuffer()),snapshot.lines.length);
 }
 return bytes;
}
