import {
  PDFDocument, StandardFonts, clip, endPath, popGraphicsState, pushGraphicsState, rectangle, rgb,
  type PDFFont, type PDFPage,
} from 'pdf-lib';
import { PNG } from 'pdf-lib/cjs/utils/png';
import { signaturePhotoBounds } from './signature-image-layout';
import type { SupplierReviewLabel } from './supplier-mail/rules';
import { companySealDataUrl } from './company-seal';
import { signatureSchema, type Signature } from './purchase-orders/signature';
import { smoothSignatureStroke } from './purchase-orders/signature-drawing';

export type SupplierQuotationReview = {
  verifier: { key: 'kevin' | 'fikri'; name: string; at: string; signature: unknown };
  approver: { key: 'james'; name: string; at: string; signature: unknown } | null;
  additionalVerifier?: { key: 'kevin' | 'fikri'; name: string; at: string; signature: unknown };
};

type SavedSigner = { key: 'kevin' | 'fikri' | 'james'; name: string; at: string; signature: Signature };
type Box = { x: number; top: number; width: number; height: number };
type TextMark = Box & { text: string };
const ink = rgb(.08, .1, .12);
const gold = rgb(.55, .47, .29);
const verifierInk: Box = { x: 218, top: 659, width: 124, height: 44 };
const jamesInk: Box = { x: 363, top: 661, width: 104, height: 42 };
const companySeal: Box = { x: 478, top: 661, width: 42, height: 42 };

function timestamp(value: unknown) {
  if (typeof value !== 'string') throw Error('The saved review timestamp is missing or invalid.');
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!parts || !Number.isFinite(Date.parse(value))) throw Error('The saved review timestamp is missing or invalid.');
  const [year, month, day, hour, minute, second] = parts.slice(1).map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day
    || calendar.getUTCHours() !== hour || calendar.getUTCMinutes() !== minute || calendar.getUTCSeconds() !== second) {
    throw Error('The saved review timestamp is missing or invalid.');
  }
  return value;
}

/** Validate actual saved ink without rendering a PDF or consulting any service. */
export function validateSupplierQuotationSignature(value: unknown): Signature {
  const parsed = signatureSchema.safeParse(value);
  if (!parsed.success) throw Error('The saved review signature is missing or invalid.');
  const signature = parsed.data;
  try {
    if (signature.imageDataUrl) {
      const bytes = Uint8Array.from(atob(signature.imageDataUrl.slice(22)), char => char.charCodeAt(0));
      const png = PNG.load(bytes);
      let visible = 0;
      for (let i = 0; i < png.width * png.height; i++) {
        if ((png.alphaChannel?.[i] ?? 255) > 30 && Math.min(...png.rgbChannel.subarray(i * 3, i * 3 + 3)) < 210) visible++;
      }
      if (visible < 12) throw Error('blank');
    } else {
      const length = signature.strokes.reduce((total, stroke) => total + stroke.slice(1).reduce((sum, point, i) =>
        sum + Math.hypot((point[0] - stroke[i][0]) * 900, (point[1] - stroke[i][1]) * 270), 0), 0);
      if (length < 12) throw Error('blank');
    }
  } catch {
    throw Error('The saved review signature is missing or invalid.');
  }
  return signature;
}

function savedSigner(value: unknown, role: 'verifier' | 'approver'): SavedSigner {
  if (!value || typeof value !== 'object') throw Error('The saved ' + role + ' signature is missing or invalid.');
  const signer = value as Record<string, unknown>;
  if (!(role === 'verifier' ? ['kevin', 'fikri'] : ['james']).includes(String(signer.key))) {
    throw Error('The saved quotation reviewer is invalid.');
  }
  if (typeof signer.name !== 'string' || !signer.name.trim() || signer.name.length > 100 || /[\x00-\x1f\x7f]/.test(signer.name)) {
    throw Error('The saved review name is missing or invalid.');
  }
  let signature: Signature;
  try { signature = validateSupplierQuotationSignature(signer.signature); }
  catch { throw Error('The saved ' + role + ' signature is missing or invalid.'); }
  return { key: signer.key as SavedSigner['key'], name: signer.name.trim(), at: timestamp(signer.at), signature };
}

function savedReview(review: SupplierQuotationReview) {
  const verifier = savedSigner(review?.verifier, 'verifier');
  if (review.approver === undefined) throw Error('The quotation approval snapshot is missing.');
  const approver = review.approver === null ? null : savedSigner(review.approver, 'approver');
  const additionalVerifier = review.additionalVerifier ? savedSigner(review.additionalVerifier, 'verifier') : null;
  if (additionalVerifier?.key === verifier.key) throw Error('Duplicate verifier signature.');
  if (approver && Date.parse(approver.at) < Math.max(Date.parse(verifier.at), additionalVerifier ? Date.parse(additionalVerifier.at) : 0)) throw Error('James approval cannot precede quotation verification.');
  return { verifier, approver, additionalVerifier };
}

/** Reject incomplete or inconsistent saved evidence before cache/gateway access. */
export function validateSupplierQuotationReview(review: SupplierQuotationReview): void {
  savedReview(review);
}

function timeLabel(at: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(new Date(at));
  const part = (key: string) => parts.find(value => value.type === key)!.value;
  return `${part('day')}/${part('month')}/${part('year')} ${part('hour')}:${part('minute')}:${part('second')} MYT`;
}

function text(page: PDFPage, font: PDFFont, value: string, x: number, top: number, size: number) {
  page.drawText(value, { x, y: page.getHeight() - top - size, size, font, color: ink });
}

async function signature(pdf: PDFDocument, page: PDFPage, value: Signature, box: Box) {
  const bottom = page.getHeight() - box.top - box.height;
  if (value.imageDataUrl) {
    const bounds = signaturePhotoBounds(value.imageDataUrl);
    const image = await pdf.embedPng(value.imageDataUrl);
    const scale = Math.min((box.width - 2) / bounds.width, (box.height - 2) / bounds.height);
    // Saved PNGs can contain white/transparent margins. Clip the full image so
    // none of those margins can paint over the original supplier document.
    page.pushOperators(pushGraphicsState(), rectangle(box.x, bottom, box.width, box.height), clip(), endPath());
    page.drawImage(image, {
      x: box.x + box.width / 2 - (bounds.left + bounds.width / 2) * scale,
      y: bottom + box.height / 2 - (bounds.imageHeight - bounds.top - bounds.height / 2) * scale,
      width: bounds.imageWidth * scale, height: bounds.imageHeight * scale,
    });
    page.pushOperators(popGraphicsState());
  } else {
    const strokes = value.strokes.map(smoothSignatureStroke);
    const points = strokes.flat();
    const left = Math.min(...points.map(point => point[0] * 900));
    const right = Math.max(...points.map(point => point[0] * 900));
    const top = Math.min(...points.map(point => point[1] * 270));
    const down = Math.max(...points.map(point => point[1] * 270));
    const scale = Math.min((box.width - 2) / Math.max(1, right - left), (box.height - 2) / Math.max(1, down - top));
    const point = ([x, y]: [number, number]) => ({
      x: box.x + box.width / 2 + (x * 900 - (left + right) / 2) * scale,
      y: bottom + box.height / 2 - (y * 270 - (top + down) / 2) * scale,
    });
    for (const stroke of strokes) for (let i = 1; i < stroke.length; i++) {
      page.drawLine({ start: point(stroke[i - 1]), end: point(stroke[i]), thickness: 1.1, color: ink });
    }
  }
}

async function seal(pdf: PDFDocument, page: PDFPage, box: Box) {
  const image = await pdf.embedPng(companySealDataUrl);
  page.drawImage(image, { x: box.x, y: page.getHeight() - box.top - box.height, width: box.width, height: box.height });
}

/** Only stamp the known MFE form when its anchors and every new ink area agree. */
async function safeMfeTemplate(bytes: Uint8Array, source: PDFDocument, hasApprover: boolean) {
  if (source.getPageCount() !== 1) return false;
  const page = source.getPage(0), crop = page.getCropBox();
  if (page.getRotation().angle !== 0 || page.getWidth() !== 612 || page.getHeight() !== 792
    || crop.x !== 0 || crop.y !== 0 || crop.width !== 612 || crop.height !== 792) return false;
  let task: { destroy(): Promise<void> } | undefined;
  try {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loading = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: true });
    task = loading;
    const document = await loading.promise, original = await document.getPage(1);
    const content = await original.getTextContent();
    const marks: TextMark[] = content.items.flatMap(item => 'str' in item ? [{
      text: item.str.trim(), x: item.transform[4], top: 792 - item.transform[5] - item.height,
      width: item.width, height: item.height,
    }] : []);
    const all = marks.map(mark => mark.text).join(' ');
    const anchor = (value: string, x: number, top: number, width: number) => {
      const found = marks.filter(mark => mark.text === value);
      return found.length === 1 && Math.abs(found[0].x - x) <= 1 && Math.abs(found[0].top - top) <= 1
        && Math.abs(found[0].width - width) <= 2;
    };
    if (!/MFE\s+SERVICES\s+SDN\.?\s*BHD\.?/i.test(all) || !/\bQUOTATION\b/i.test(all)
      || !anchor('Buyer Acceptance and Endorsement', 360, 649.831, 127.332)
      || !anchor('Issued By', 37.44, 649.83, 34.418)
      || !anchor('Sale Executive / Manager', 80.475, 710.031, 82.41)
      || !anchor('Authorized Signature And Company Stamp', 374.951, 710.031, 139.539)
      || !anchor('We specialize in fire protection system installation and maintenance.', 161.28, 751.703, 268.296)) return false;
    const boxes: Box[] = [
      // Include font ascenders/descenders and the measured half-point left
      // antialiasing overhang of bold V/A at these nominal text origins.
      { x: 213, top: 643.5, width: 133, height: 14 }, verifierInk,
      { x: 213, top: 711.5, width: 133, height: 13 }, { x: 213, top: 727.5, width: 133, height: 12 },
      ...(hasApprover ? [jamesInk, companySeal, { x: 358, top: 720.5, width: 172, height: 13 }, { x: 358, top: 732.5, width: 172, height: 12 }]
        : [{ x: 358, top: 662.5, width: 172, height: 14 }]),
    ];
    if (boxes.some(box => marks.some(mark => mark.text && mark.x < box.x + box.width && mark.x + mark.width > box.x
      && mark.top < box.top + box.height && mark.top + mark.height > box.top))) return false;
    // Text anchors alone cannot detect a supplier's signature image or a moved
    // graphic. Inspect the rendered areas too, and fall back if any are occupied.
    const { createCanvas } = await import('@napi-rs/canvas');
    const canvas = createCanvas(1224, 1584), context = canvas.getContext('2d');
    await original.render({
      canvas: null, canvasContext: context as unknown as CanvasRenderingContext2D,
      viewport: original.getViewport({ scale: 2 }), background: '#ffffff',
    }).promise;
    for (const box of boxes) {
      const pixels = context.getImageData(Math.floor(box.x * 2), Math.floor(box.top * 2), Math.ceil(box.width * 2), Math.ceil(box.height * 2)).data;
      for (let i = 0; i < pixels.length; i += 4) if (Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) < 230 && pixels[i + 3] > 30) return false;
    }
    return true;
  } catch {
    return false;
  } finally {
    await task?.destroy().catch(() => {});
  }
}

// Invoice signatures belong on the original invoice, never on supporting photo
// pages. Fail closed when the first page cannot be rendered or safely stamped.
export const INVOICE_SIGNATURE_SPACE_ERROR =
  'The invoice has no safely verified space for signatures on its first page. Use an invoice with sufficient blank space; no extra approval page will be added.';

const invoicePanelWidth = 292;
const invoicePanelRow = 88;
const invoicePanelMargin = 5;

async function safeInvoicePanel(bytes: Uint8Array, source: PDFDocument, rows: number): Promise<Box | null> {
  const page = source.getPage(0), { width, height } = page.getSize(), crop = page.getCropBox(), media = page.getMediaBox();
  const panelHeight = rows * invoicePanelRow;
  // PDF.js viewport coordinates must agree exactly with pdf-lib coordinates.
  // Never rely on a guessed transform for rotated/cropped or unusual formats.
  if (page.getRotation().angle !== 0 || media.x !== 0 || media.y !== 0 || crop.x !== 0 || crop.y !== 0
    || Math.abs(crop.width - width) > .01 || Math.abs(crop.height - height) > .01
    || width > 1200 || height > 1800 || width < 520 || height < 400) return null;
  const scale = 2;
  let task: { destroy(): Promise<void> } | undefined;
  try {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loading = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: true, stopAtErrors: true });
    task = loading;
    const original = await (await loading.promise).getPage(1);
    const viewport = original.getViewport({ scale });
    if (Math.abs(viewport.width - width * scale) > .1 || Math.abs(viewport.height - height * scale) > .1) return null;
    const marks: TextMark[] = (await original.getTextContent()).items.flatMap(item => {
      if (!('str' in item) || !item.str.trim()) return [];
      const [a,b,c,d,x,y] = item.transform;
      // Conservative bounds for visible text, including nonhorizontal text.
      const length = Math.hypot(a,b) || 1, tx = item.width*a/length, ty = item.width*b/length;
      const corners = [[x,y],[x+tx,y+ty],[x+c,y+d],[x+tx+c,y+ty+d]];
      const left = Math.min(...corners.map(p=>p[0])), right = Math.max(...corners.map(p=>p[0]));
      const bottom = Math.min(...corners.map(p=>p[1])), top = Math.max(...corners.map(p=>p[1]));
      return [{text:item.str.trim(),x:left-2,top:height-top-2,width:right-left+4,height:top-bottom+4}];
    });
    // Invisible form fields, links and annotations also occupy reserved space.
    const annotations = (await original.getAnnotations({intent:'display'})).flatMap(annotation => {
      const rect = annotation.rect;
      if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isFinite)) return [];
      return [{x:Math.min(rect[0],rect[2]),top:height-Math.max(rect[1],rect[3]),
        width:Math.abs(rect[2]-rect[0]),height:Math.abs(rect[3]-rect[1])}];
    });
    const { createCanvas } = await import('@napi-rs/canvas');
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height)), context = canvas.getContext('2d');
    await original.render({canvas:null,canvasContext:context as unknown as CanvasRenderingContext2D,viewport,background:'#ffffff'}).promise;
    const pixels = context.getImageData(0,0,canvas.width,canvas.height).data;
    // A summed-area table allows testing each candidate box against every
    // rendered pixel (including scanned images, supplier stamps and ruled lines).
    const stride = canvas.width+1, integral = new Uint32Array(stride*(canvas.height+1));
    for (let y=0;y<canvas.height;y++) {
      let row=0;
      for(let x=0;x<canvas.width;x++) {
        const i=(y*canvas.width+x)*4;
        if(Math.min(pixels[i],pixels[i+1],pixels[i+2])<230 && pixels[i+3]>30) row++;
        integral[(y+1)*stride+x+1]=integral[y*stride+x+1]+row;
      }
    }
    const intersects = (a:Box,b:Box) => a.x<b.x+b.width && a.x+a.width>b.x && a.top<b.top+b.height && a.top+a.height>b.top;
    const clear = (panel:Box) => {
      const box={x:panel.x-invoicePanelMargin,top:panel.top-invoicePanelMargin,
        width:panel.width+2*invoicePanelMargin,height:panel.height+2*invoicePanelMargin};
      if([...marks,...annotations].some(mark=>intersects(box,mark))) return false;
      const x=Math.floor(box.x*scale), y=Math.floor(box.top*scale), r=Math.ceil((box.x+box.width)*scale), b=Math.ceil((box.top+box.height)*scale);
      return integral[b*stride+r]-integral[y*stride+r]-integral[b*stride+x]+integral[y*stride+x]===0;
    };
    // Prefer the right of the seller's Prepared By / Issued By block, otherwise
    // the lower-right of the original invoice. Search only the lower page.
    const anchorPattern=/prepared\s*by|issued\s*by|authori[sz]ed\s*by|disediakan\s*oleh/i;
    const anchor=marks.find(mark=>{
      if(mark.x>=width*.5 || mark.top<=height*.35) return false;
      // PDF text can split "PREPARED" and "BY" into distinct glyph runs.
      // Only join adjacent marks on the same baseline, not unrelated words.
      const next=marks.filter(other=>other!==mark && Math.abs(other.top-mark.top)<=3 &&
        other.x>=mark.x+mark.width-5 && other.x<=mark.x+mark.width+25).sort((a,b)=>a.x-b.x)[0];
      return anchorPattern.test(mark.text) || (next && anchorPattern.test(mark.text+' '+next.text));
    });
    const minTop=Math.ceil(height*.38), maxTop=Math.floor(height-24-panelHeight);
    const preferredTop=Math.max(minTop,Math.min(maxTop,Math.round(anchor?.top??height*.62)));
    const right=Math.floor(width-24-invoicePanelWidth), left=Math.max(24,Math.floor(width*.40));
    const xs=[right]; for(let x=right-6;x>=left;x-=6) xs.push(x);
    if(right<left || maxTop<minTop) return null;
    const ys=[preferredTop]; for(let offset=4;preferredTop+offset<=maxTop || preferredTop-offset>=minTop;offset+=4) {
      if(preferredTop+offset<=maxTop) ys.push(preferredTop+offset);
      if(preferredTop-offset>=minTop) ys.push(preferredTop-offset);
    }
    for(const top of ys) for(const x of xs) {
      const panel={x,top,width:invoicePanelWidth,height:panelHeight};
      if(clear(panel)) return panel;
    }
    return null;
  } catch {
    return null;
  } finally {
    await task?.destroy().catch(()=>{});
  }
}

async function stampInvoice(pdf: PDFDocument, original: Uint8Array, regular: PDFFont, bold: PDFFont,
  verifier: SavedSigner, additionalVerifier: SavedSigner | null, approver: SavedSigner | null) {
  const panel = await safeInvoicePanel(original,pdf,additionalVerifier ? 2 : 1);
  if (!panel) throw Error(INVOICE_SIGNATURE_SPACE_ERROR);
  const page=pdf.getPage(0);
  const drawSigner=async(signer:SavedSigner,x:number,top:number,width:number,isApprover=false)=>{
    const caption=isApprover?'Approved by James':'Verified by '+(signer.key==='kevin'?'Kevin':'Fikri');
    text(page,bold,caption,x,top,9);
    await signature(pdf,page,signer.signature,{x,top:top+12,width:isApprover?width-46:width,height:42});
    if(isApprover) await seal(pdf,page,{x:x+width-40,top:top+13,width:38,height:38});
    const nameSize=Math.min(8,width/regular.widthOfTextAtSize(signer.name,1));
    if(nameSize<6.5) throw Error('The saved review name cannot be printed safely.');
    text(page,regular,signer.name,x,top+58,nameSize);
    text(page,regular,timeLabel(signer.at),x,top+70,6.5);
  };
  await drawSigner(verifier,panel.x+3,panel.top+3,125);
  if(additionalVerifier) await drawSigner(additionalVerifier,panel.x+3,panel.top+invoicePanelRow+3,125);
  if(approver) await drawSigner(approver,panel.x+143,panel.top+3,146,true);
  else text(page,bold,'Pending James approval',panel.x+143,panel.top+3,9);
}

/** Render only saved review evidence; this function never creates an approval. */
export async function supplierQuotationReviewedPdf(original: Uint8Array, review: SupplierQuotationReview, label: SupplierReviewLabel = 'quotation', forceApprovalPage = false): Promise<{
  bytes: Uint8Array; placement: 'mfe-original' | 'invoice-original' | 'approval-page';
}> {
  const { verifier, approver, additionalVerifier } = savedReview(review);
  const pdf = await PDFDocument.load(original, { updateMetadata: false });
  if (!pdf.getPageCount()) throw Error('The original quotation PDF has no pages.');
  const regular = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  // Unsupported glyphs must not silently change the recorded person's name.
  try { regular.encodeText(verifier.name); if (approver) regular.encodeText(approver.name); if (additionalVerifier) regular.encodeText(additionalVerifier.name); }
  catch { throw Error('The saved review name cannot be printed safely.'); }
  // Invoice review always uses the original page, including manual uploads.
  // A historic forceApprovalPage setting must not add another invoice page.
  if (label === 'invoice') {
    await stampInvoice(pdf,original,regular,bold,verifier,additionalVerifier,approver);
    return {bytes:await pdf.save(),placement:'invoice-original'};
  }
  const title = 'Verified by ' + (verifier.key === 'kevin' ? 'Kevin' : 'Fikri');
  const fits = regular.widthOfTextAtSize(verifier.name, 8) <= 132 && (!approver || regular.widthOfTextAtSize(approver.name, 8) <= 171);
  if (!forceApprovalPage && !additionalVerifier && label === 'quotation' && fits && await safeMfeTemplate(original, pdf, !!approver)) {
    const page = pdf.getPage(0);
    text(page, bold, title, 214, 645, 9);
    await signature(pdf, page, verifier.signature, verifierInk);
    text(page, regular, verifier.name, 214, 713, 8);
    text(page, regular, timeLabel(verifier.at), 214, 729, 6.5);
    if (approver) {
      await signature(pdf, page, approver.signature, jamesInk);
      await seal(pdf, page, companySeal);
      text(page, bold, 'Approved by James', 359, 722, 9);
      text(page, regular, timeLabel(approver.at), 359, 734, 6.5);
    } else {
      text(page, bold, 'Pending James approval', 359, 664, 9);
    }
    return { bytes: await pdf.save(), placement: 'mfe-original' };
  }
  // Unknown forms retain their exact original pages, including all prices,
  // terms and supplier signatures. Review evidence is a separate final page.
  const page = pdf.addPage([612, 792]);
  text(page, bold, 'KLG CAMPUS RESIDENCE', 42, 40, 13);
  text(page, bold, `Supplier ${label} review`, 42, 70, 18);
  text(page, regular, `This review accompanies the original ${label} on the preceding page(s).`, 42, 106, 10);
  page.drawLine({ start: { x: 42, y: 664 }, end: { x: 570, y: 664 }, color: gold, thickness: 1 });
  // Historical uploads may have two genuine verifiers. Show both in
  // independent rows and retain James's actual timestamp and seal.
  if (additionalVerifier) {
    for (const [index, signer] of [verifier, additionalVerifier, approver].entries()) {
      const top = 150 + index * 190;
      const caption = signer ? (signer.key === 'james' ? 'Approved by James' : 'Verified by ' + (signer.key === 'kevin' ? 'Kevin' : 'Fikri')) : 'Pending James approval';
      text(page, bold, caption, 42, top, 12);
      if (!signer) continue;
      await signature(pdf, page, signer.signature, {x:46,top:top+28,width:250,height:65});
      if (signer.key === 'james') await seal(pdf,page,{x:350,top:top+28,width:65,height:65});
      page.drawLine({start:{x:42,y:792-top-102},end:{x:340,y:792-top-102},color:gold,thickness:.6});
      text(page,regular,signer.name,42,top+109,Math.min(11,528/regular.widthOfTextAtSize(signer.name,1)));
      text(page,regular,timeLabel(signer.at),42,top+132,10);
    }
    return {bytes:await pdf.save(),placement:'approval-page'};
  }
  for (const [index, signer] of [verifier, approver].entries()) {
    const top = 166 + index * 225;
    text(page, bold, index === 0 ? title : approver ? 'Approved by James' : 'Pending James approval', 42, top, 12);
    if (!signer) continue;
    await signature(pdf, page, signer.signature, { x: 46, top: top + 38, width: 250, height: 80 });
    if (index === 1) await seal(pdf, page, { x: 350, top: top + 38, width: 80, height: 80 });
    page.drawLine({ start: { x: 42, y: 792 - top - 130 }, end: { x: 340, y: 792 - top - 130 }, color: gold, thickness: .6 });
    const size = Math.min(11, 528 / regular.widthOfTextAtSize(signer.name, 1));
    text(page, regular, signer.name, 42, top + 145, size);
    text(page, regular, timeLabel(signer.at), 42, top + 168, 10);
  }
  return { bytes: await pdf.save(), placement: 'approval-page' };
}

