// @vitest-environment node
import { decodePDFRawStream, degrees, rgb, PDFArray, PDFDocument, PDFName, PDFRawStream, StandardFonts } from 'pdf-lib';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { sampleSignaturePng } from '@/test/signature-image';
import { companySealDataUrl } from './company-seal';
import { supplierQuotationReviewedPdf, validateSupplierQuotationReview, validateSupplierQuotationSignature } from './supplier-quotation-reviewed-pdf';

type Review = Parameters<typeof supplierQuotationReviewedPdf>[1];
const ink = { strokes: [[[.08, .22], [.24, .77], [.57, .15], [.9, .52]], [[.25, .66], [.74, .61]]] };
const verifiedAt = '2026-12-01T05:03:20Z';
const approvedAt = '2026-12-01T06:04:30Z';
const review: Review = {
  verifier: { key: 'kevin', name: 'Kevin Lee', at: verifiedAt, signature: ink },
  approver: { key: 'james', name: 'James', at: approvedAt, signature: ink },
};

it('validates reusable saved ink and review evidence without requiring a PDF', () => {
  expect(validateSupplierQuotationSignature(ink)).toEqual(ink);
  expect(validateSupplierQuotationSignature({ strokes: [], imageDataUrl: sampleSignaturePng }).imageDataUrl).toBe(sampleSignaturePng);
  expect(validateSupplierQuotationReview(review)).toBeUndefined();
  expect(validateSupplierQuotationReview({ ...review, approver: null })).toBeUndefined();
  expect(() => validateSupplierQuotationSignature({ strokes: [[[.4, .4], [.4, .4]]] })).toThrow('signature');
  expect(() => validateSupplierQuotationReview({ ...review, approver: { ...review.approver!, at: '2026-12-01T00:00:00Z' } })).toThrow('precede');
});

async function original(options: { size?: [number, number]; pages?: number; rotation?: number; scanned?: boolean } = {}) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let n = 0; n < (options.pages ?? 1); n++) {
    const page = pdf.addPage(options.size ?? [612, 792]);
    if (options.rotation) page.setRotation(degrees(options.rotation));
    if (options.scanned) {
      page.drawImage(await pdf.embedPng(sampleSignaturePng), { x: 40, y: 100, width: 180, height: 54 });
    } else {
      page.drawText(`Original supplier quotation page ${n + 1} - ORIGINAL-123`, { font, size: 12, x: 36, y: 700 });
      page.drawText('Original seller terms and price RM 1234.56', { font, size: 10, x: 36, y: 40 });
    }
  }
  return pdf.save();
}

// Synthetic form geometry only. No real supplier document or personal ink is
// stored here; the original seller mark is the shared synthetic PNG fixture.
async function mfeForm(options: { shiftedAnchor?: boolean; occupied?: 'text' | 'image' | 'rectangle' | 'seal' } = {}) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([612, 792]);
  page.drawText('MFE SERVICES SDN. BHD.', { font, size: 16, x: 36, y: 750 });
  page.drawText('QUOTATION - SYNTHETIC GEOMETRY FIXTURE', { font, size: 12, x: 36, y: 700 });
  page.drawText('Original price RM 1234.56 and original seller terms', { font, size: 10, x: 36, y: 300 });
  const anchors: [string, number, number, number][] = [
    ['Buyer Acceptance and Endorsement', 360 + (options.shiftedAnchor ? 3 : 0), 649.831, 127.332],
    ['Issued By', 37.44, 649.83, 34.418],
    ['Sale Executive / Manager', 80.475, 710.031, 82.41],
    ['Authorized Signature And Company Stamp', 374.951, 710.031, 139.539],
    ['We specialize in fire protection system installation and maintenance.', 161.28, 751.703, 268.296],
  ];
  for (const [value, x, top, width] of anchors) {
    // Match the source anchor geometry while using an embedded standard font.
    const size = width / font.widthOfTextAtSize(value, 1);
    page.drawText(value, { font, size, x, y: 792 - top - size });
  }
  page.drawImage(await pdf.embedPng(sampleSignaturePng), { x: 75, y: 792 - 674 - 27, width: 90, height: 27 });
  if (options.occupied === 'text') {
    page.drawText('Existing mark', { font, size: 8, x: 228, y: 792 - 680 - 8 });
  } else if (options.occupied === 'image') {
    page.drawImage(await pdf.embedPng(sampleSignaturePng), { x: 228, y: 792 - 680 - 15, width: 50, height: 15 });
  } else if (options.occupied === 'rectangle') {
    page.drawRectangle({ x: 228, y: 792 - 680 - 10, width: 40, height: 10 });
  } else if (options.occupied === 'seal') {
    page.drawRectangle({ x: 490, y: 792 - 685 - 10, width: 12, height: 10 });
  }
  return pdf.save();
}

function sourcePageContent(pdf: PDFDocument, index: number) {
  const page = pdf.getPage(index);
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map(object => pdf.context.lookup(object)) : [contents];
  return {
    size: page.getSize(),
    rotation: page.getRotation(),
    streams: streams.map(stream => {
      expect(stream).toBeInstanceOf(PDFRawStream);
      return Buffer.from(decodePDFRawStream(stream as PDFRawStream).decode()).toString('base64');
    }),
  };
}

async function text(bytes: Uint8Array) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: true });
  try {
    const document = await task.promise;
    const pages: string[] = [];
    for (let n = 1; n <= document.numPages; n++) {
      pages.push((await (await document.getPage(n)).getTextContent()).items.map(item => 'str' in item ? item.str : '').join(' '));
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

type Raster = { width: number; height: number; data: Uint8ClampedArray };
type Region = { x: number; top: number; width: number; height: number };
async function raster(bytes: Uint8Array, pageNumber = 1): Promise<Raster> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { createCanvas } = await import('@napi-rs/canvas');
  const task = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: true });
  try {
    const page = await (await task.promise).getPage(pageNumber), viewport = page.getViewport({ scale: 2 });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const context = canvas.getContext('2d');
    await page.render({ canvas: null, canvasContext: context as unknown as CanvasRenderingContext2D, viewport, background: '#ffffff' }).promise;
    return { width: canvas.width, height: canvas.height, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
  } finally { await task.destroy(); }
}
function pixelBounds(image: Raster, region: Region) {
  let left = image.width, top = image.height, right = -1, bottom = -1, pixels = 0;
  for (let y = Math.floor(region.top * 2); y < Math.ceil((region.top + region.height) * 2); y++) {
    for (let x = Math.floor(region.x * 2); x < Math.ceil((region.x + region.width) * 2); x++) {
      const offset = (y * image.width + x) * 4;
      if (Math.min(image.data[offset], image.data[offset + 1], image.data[offset + 2]) < 190) {
        left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); pixels++;
      }
    }
  }
  return { x: left / 2, top: top / 2, width: Math.max(0, right - left + 1) / 2, height: Math.max(0, bottom - top + 1) / 2, pixels };
}
function imageObjects(pdf: PDFDocument) {
  return pdf.context.enumerateIndirectObjects().flatMap(([, object]) => object instanceof PDFRawStream
    && object.dict.get(PDFName.of('Subtype'))?.toString() === '/Image' ? [object] : []);
}
async function sealImageCount(bytes: Uint8Array) {
  const source = await PDFDocument.create();
  source.addPage().drawImage(await source.embedPng(companySealDataUrl), { x: 0, y: 0, width: 42, height: 42 });
  const shared = imageObjects(await PDFDocument.load(await source.save())).map(image => Buffer.from(decodePDFRawStream(image).decode()).toString('base64'));
  return imageObjects(await PDFDocument.load(bytes)).filter(image => shared.includes(Buffer.from(decodePDFRawStream(image).decode()).toString('base64'))).length;
}

it.each([
  ['unknown', {}],
  ['scanned', { scanned: true }],
  ['rotated', { rotation: 90 }],
  ['A4', { size: [595.28, 841.89] as [number, number] }],
  ['multiple-page', { pages: 2 }],
])('appends an approval page to a %s quotation and preserves all original page content and geometry', async (_template, options) => {
  const bytes = await original(options);
  const inputCopy = new Uint8Array(bytes);
  const source = await PDFDocument.load(bytes);
  const result = await supplierQuotationReviewedPdf(bytes, review);
  const output = await PDFDocument.load(result.bytes);
  expect(result.placement).toBe('approval-page');
  expect(output.getPageCount()).toBe(source.getPageCount() + 1);
  for (let n = 0; n < source.getPageCount(); n++) {
    expect(sourcePageContent(output, n)).toEqual(sourcePageContent(source, n));
  }
  expect(bytes).toEqual(inputCopy);
  const approval = (await text(result.bytes)).at(-1)!;
  expect(approval).toContain('Kevin Lee');
  expect(approval).toContain('James');
  expect(approval).toContain('13:03:20');
  expect(approval).toContain('14:04:30');
  expect(approval).not.toContain('Pending James approval');
});

it('renders the actual Fikri and uploaded James signature snapshots on the fallback approval page', async () => {
  const result = await supplierQuotationReviewedPdf(await original(), {
    verifier: { ...review.verifier, key: 'fikri', name: 'Fikri', signature: ink },
    approver: { ...review.approver!, signature: { strokes: [], imageDataUrl: sampleSignaturePng } },
  });
  const approval = (await text(result.bytes)).at(-1)!;
  expect(approval).toContain('Fikri');
  expect(approval).toContain('James');
  expect(approval).not.toContain('Kevin');
  const pdf = await PDFDocument.load(result.bytes);
  expect(pdf.context.enumerateIndirectObjects().some(([, object]) => object instanceof PDFRawStream
    && object.dict.get(PDFName.of('Subtype'))?.toString() === '/Image')).toBe(true);
});

it('shows pending James approval without inventing his approval time or signature', async () => {
  const result = await supplierQuotationReviewedPdf(await original(), { ...review, approver: null });
  const approval = (await text(result.bytes)).at(-1)!;
  expect(result.placement).toBe('approval-page');
  expect(approval).toContain('Pending James approval');
  expect(approval).toContain('Kevin Lee');
  expect(approval).toContain('13:03:20');
  expect(approval).not.toContain('14:04:30');
  expect(approval).not.toMatch(/Approved by James|SAMPLE SIGNATURE/);
});

it.each([
  ['missing verifier signature', { verifier: { ...review.verifier, signature: undefined } }],
  ['missing approval signature', { approver: { ...review.approver!, signature: undefined } }],
  ['empty verifier strokes', { verifier: { ...review.verifier, signature: { strokes: [] } } }],
  ['empty approval strokes', { approver: { ...review.approver!, signature: { strokes: [] } } }],
  ['stationary verifier stroke', { verifier: { ...review.verifier, signature: { strokes: [[[.4, .4], [.4, .4]]] } } }],
  ['stationary approval stroke', { approver: { ...review.approver!, signature: { strokes: [[[.4, .4], [.4, .4]]] } } }],
  ['out-of-bounds verifier stroke', { verifier: { ...review.verifier, signature: { strokes: [[[0, 0], [2, .5]]] } } }],
  ['invalid approval image', { approver: { ...review.approver!, signature: { strokes: [], imageDataUrl: 'data:image/png;base64,invalid' } } }],
])('fails closed for a %s rather than producing an apparently signed quotation', async (_case, overrides) => {
  await expect(supplierQuotationReviewedPdf(await original(), { ...review, ...overrides } as Review)).rejects.toThrow();
});

it.each([
  ['transparent', { r: 0, g: 0, b: 0, alpha: 0 }],
  ['white', { r: 255, g: 255, b: 255, alpha: 1 }],
])('rejects a schema-valid %s PNG with no visible signature ink', async (_case, background) => {
  const image = await sharp({ create: { width: 180, height: 54, channels: 4, background } }).png().toBuffer();
  const signature = { strokes: [], imageDataUrl: `data:image/png;base64,${image.toString('base64')}` };
  expect(() => validateSupplierQuotationSignature(signature)).toThrow('signature');
  expect(() => validateSupplierQuotationReview({ ...review, approver: { ...review.approver!, signature } })).toThrow('signature');
  await expect(supplierQuotationReviewedPdf(await original(), {
    ...review, approver: { ...review.approver!, signature },
  })).rejects.toThrow();
});

it.each([
  ['blank verifier name', { verifier: { ...review.verifier, name: '   ' } }],
  ['missing verifier name', { verifier: { ...review.verifier, name: undefined } }],
  ['blank approver name', { approver: { ...review.approver!, name: '' } }],
  ['missing approver name', { approver: { ...review.approver!, name: undefined } }],
  ['missing verifier time', { verifier: { ...review.verifier, at: '' } }],
  ['invalid verifier time', { verifier: { ...review.verifier, at: 'not a timestamp' } }],
  ['impossible verifier date', { verifier: { ...review.verifier, at: '2026-02-30T05:03:20Z' } }],
  ['missing approver time', { approver: { ...review.approver!, at: undefined } }],
  ['invalid approver time', { approver: { ...review.approver!, at: 'not a timestamp' } }],
  ['approval before verification', { approver: { ...review.approver!, at: '2026-12-01T05:03:19Z' } }],
])('fails closed for %s without filling in an invented review fact', async (_case, overrides) => {
  await expect(supplierQuotationReviewedPdf(await original(), { ...review, ...overrides } as Review)).rejects.toThrow();
});

it('rejects corrupt input instead of returning a signed substitute PDF', async () => {
  await expect(supplierQuotationReviewedPdf(new Uint8Array(Buffer.from('not a PDF')), review)).rejects.toThrow();
});

it('places saved verification and approval on a known blank MFE form while retaining the left seller mark and original terms', async () => {
  const bytes = await mfeForm();
  const source = await PDFDocument.load(bytes);
  const result = await supplierQuotationReviewedPdf(bytes, {
    ...review, approver: { ...review.approver!, signature: { strokes: [], imageDataUrl: sampleSignaturePng } },
  });
  const output = await PDFDocument.load(result.bytes);
  expect(result.placement).toBe('mfe-original');
  expect(output.getPageCount()).toBe(1);
  const sourceContent = sourcePageContent(source, 0);
  const outputContent = sourcePageContent(output, 0);
  expect(outputContent.size).toEqual(sourceContent.size);
  expect(outputContent.rotation).toEqual(sourceContent.rotation);
  expect(outputContent.streams).toEqual(expect.arrayContaining(sourceContent.streams));
  const content = (await text(result.bytes))[0];
  expect(content).toContain('Original price RM 1234.56 and original seller terms');
  expect(content).toContain('Sale Executive / Manager');
  expect(content).toContain('Verified by Kevin');
  expect(content).toContain('Approved by James');
  expect(content).toContain('13:03:20');
  expect(content).toContain('14:04:30');
  expect(content).not.toContain('Pending James approval');
});

it('keeps the known MFE form on one page while James approval remains pending', async () => {
  const result = await supplierQuotationReviewedPdf(await mfeForm(), { ...review, approver: null });
  expect(result.placement).toBe('mfe-original');
  expect((await PDFDocument.load(result.bytes)).getPageCount()).toBe(1);
  const content = (await text(result.bytes))[0];
  expect(content).toContain('Verified by Kevin');
  expect(content).toContain('Pending James approval');
  expect(content).toContain('13:03:20');
  expect(content).not.toContain('Approved by James');
  expect(content).not.toContain('14:04:30');
});

it.each([
  ['a shifted source anchor', { shiftedAnchor: true }],
  ['existing target-area text', { occupied: 'text' as const }],
  ['an existing target-area image', { occupied: 'image' as const }],
  ['an existing target-area rectangle', { occupied: 'rectangle' as const }],
])('uses the separate approval page for %s instead of covering original quotation content', async (_case, options) => {
  const bytes = await mfeForm(options);
  const result = await supplierQuotationReviewedPdf(bytes, review);
  const source = await PDFDocument.load(bytes);
  const output = await PDFDocument.load(result.bytes);
  expect(result.placement).toBe('approval-page');
  expect(output.getPageCount()).toBe(2);
  expect(sourcePageContent(output, 0)).toEqual(sourcePageContent(source, 0));
  const pages = await text(result.bytes);
  expect(pages[0]).not.toContain('Verified by Kevin');
  expect(pages[1]).toContain('Verified by Kevin');
  expect(pages[1]).toContain('Approved by James');
});

it.each(['drawn', 'uploaded'] as const)('visibly enlarges tall/narrow %s ink proportionally and displays the shared company chop beside James', async kind => {
  // Synthetic tall marks exercise the height limit that made the real saved
  // signatures small. There is no person's ink in this fixture.
  const tallInk = kind === 'drawn'
    ? { strokes: [[[.47, .08], [.50, .92], [.53, .16], [.49, .85]]] }
    : { strokes: [], imageDataUrl: 'data:image/png;base64,' + (await sharp(Buffer.from('<svg width="180" height="270" xmlns="http://www.w3.org/2000/svg"><path d="M70 20 L90 250 L110 40 L80 230" fill="none" stroke="black" stroke-width="5"/></svg>')).png().toBuffer()).toString('base64') };
  const source = await mfeForm();
  const result = await supplierQuotationReviewedPdf(source, {
    verifier: { ...review.verifier, signature: tallInk }, approver: { ...review.approver!, signature: tallInk },
  });
  expect(result.placement).toBe('mfe-original');
  const image = await raster(result.bytes);
  const verifier = pixelBounds(image, { x: 218, top: 659, width: 124, height: 44 });
  const james = pixelBounds(image, { x: 363, top: 661, width: 104, height: 42 });
  // Actual rasterized ink grows beyond the old 26pt/22pt usable height;
  // changing a bounding box without enlarging ink would fail these checks.
  expect(verifier.height).toBeGreaterThan(39);
  expect(james.height).toBeGreaterThan(37);
  expect(verifier.height).toBeLessThanOrEqual(44);
  expect(james.height).toBeLessThanOrEqual(42);
  expect(verifier.height / verifier.width).toBeGreaterThan(2);
  expect(james.height / james.width).toBeGreaterThan(2);
  const stamp = pixelBounds(image, { x: 478, top: 661, width: 42, height: 42 });
  expect(stamp.width).toBeGreaterThan(35); expect(stamp.height).toBeGreaterThan(35);
  expect(await sealImageCount(result.bytes)).toBeGreaterThan(0);

  const before = await raster(source);
  const changedOutsideSlots: { x: number; top: number; before: number[]; after: number[] }[] = [];
  let changedOriginalInk = 0;
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    // Bold V/A glyph antialiasing extends 0.5pt left of its nominal origin;
    // the blank-area guard reserves 1pt for that observed font overhang.
    const allowed = (x >= 213 * 2 && x < 346 * 2 && y >= 637 * 2 && y < 744 * 2)
      || (x >= 358 * 2 && x < 530 * 2 && y >= 660 * 2 && y < 745 * 2);
    for (let channel = 0; channel < 3; channel++) {
      const offset = (y * image.width + x) * 4 + channel;
      if (image.data[offset] !== before.data[offset]) {
        const start = (y * image.width + x) * 4;
        if (Math.min(before.data[start], before.data[start + 1], before.data[start + 2]) < 255) changedOriginalInk++;
        if (!allowed) changedOutsideSlots.push({ x: x / 2, top: y / 2, before: Array.from(before.data.subarray(start, start + 3)), after: Array.from(image.data.subarray(start, start + 3)) });
        break;
      }
    }
  }
  expect(changedOriginalInk).toBe(0);
  expect(changedOutsideSlots).toEqual([]);
});

it('keeps the company chop and James ink absent until actual approval on both original and fallback layouts', async () => {
  for (const source of [await mfeForm(), await original()]) {
    const result = await supplierQuotationReviewedPdf(source, { ...review, approver: null });
    const image = await raster(result.bytes, result.placement === 'mfe-original' ? 1 : 2);
    const sealRegion = result.placement === 'mfe-original'
      ? { x: 478, top: 680, width: 42, height: 23 } : { x: 350, top: 429, width: 80, height: 80 };
    expect(pixelBounds(image, sealRegion).pixels).toBe(0);
    expect(await sealImageCount(result.bytes)).toBe(0);
    const content = (await text(result.bytes)).at(-1)!;
    expect(content).toContain('Pending James approval');
    expect(content).not.toContain('Approved by James'); expect(content).not.toContain('14:04:30');
  }
});

it('places the fallback company chop only with James approval and retains the original page pixels', async () => {
  const source = await original(), result = await supplierQuotationReviewedPdf(source, review);
  expect(result.placement).toBe('approval-page');
  expect(Buffer.compare(Buffer.from((await raster(result.bytes)).data), Buffer.from((await raster(source)).data))).toBe(0);
  const image = await raster(result.bytes, 2);
  expect(pixelBounds(image, { x: 350, top: 204, width: 80, height: 80 }).pixels).toBe(0);
  expect(pixelBounds(image, { x: 350, top: 429, width: 80, height: 80 }).height).toBeGreaterThan(65);
  expect(await sealImageCount(result.bytes)).toBeGreaterThan(0);
});

it('falls back when the new chop area is occupied, and preserves that source mark in a pending preview', async () => {
  const source = await mfeForm({ occupied: 'seal' });
  const result = await supplierQuotationReviewedPdf(source, review);
  expect(result.placement).toBe('approval-page');
  expect(Buffer.compare(Buffer.from((await raster(result.bytes)).data), Buffer.from((await raster(source)).data))).toBe(0);
  const pending = await supplierQuotationReviewedPdf(source, { ...review, approver: null });
  expect(pending.placement).toBe('mfe-original');
  expect(await sealImageCount(pending.bytes)).toBe(0);
  expect(pixelBounds(await raster(pending.bytes), { x: 490, top: 685, width: 12, height: 10 }).pixels)
    .toBe(pixelBounds(await raster(source), { x: 490, top: 685, width: 12, height: 10 }).pixels);
});

// Four-page synthetic invoice with a supplier's own signature and three
// supporting pages. No actual supplier data or reviewers' private ink.
async function invoiceFixture(options:{occupied?:boolean; scanned?:boolean; rotated?:boolean}={}) {
  const pdf=await PDFDocument.create(), font=await pdf.embedFont(StandardFonts.Helvetica);
  const page=pdf.addPage([595.28,841.89]);
  page.drawText('SUPPLIER INVOICE - SYNTHETIC', {font,size:14,x:40,y:760});
  page.drawText('Grass maintenance - Original amount RM 2300.00',{font,size:12,x:40,y:510});
  page.drawText('PREPARED',{font,size:11,x:40,y:270});
  page.drawText('BY:',{font,size:11,x:108,y:270});
  page.drawImage(await pdf.embedPng(sampleSignaturePng),{x:55,y:170,width:140,height:42});
  if(options.occupied) page.drawRectangle({x:0,y:0,width:595.28,height:525,color:rgb(.6,.6,.6)});
  if(options.scanned) {
    // Graphic-only content in the preferred signature area; it must be avoided.
    page.drawImage(await pdf.embedPng(sampleSignaturePng),{x:300,y:200,width:220,height:66});
  }
  if(options.rotated) page.setRotation(degrees(90));
  for(let i=1;i<4;i++) {
    const p=pdf.addPage([595.28,841.89]);
    p.drawText('SUPPORTING PHOTO PAGE '+i,{font,x:40,y:740,size:12});
    p.drawImage(await pdf.embedPng(sampleSignaturePng),{x:40,y:400,width:300,height:90});
  }
  return pdf.save();
}

it('stamps the first page of a 4-page invoice next to the original supplier signature, retains evidence pages and never adds a fifth page',async()=>{
 const source=await invoiceFixture();
 const signed=await supplierQuotationReviewedPdf(source,review,'invoice');
 expect(signed.placement).toBe('invoice-original');
 const a=await PDFDocument.load(source), b=await PDFDocument.load(signed.bytes);
 expect(b.getPageCount()).toBe(4);
 for (const stream of sourcePageContent(a,0).streams) expect(sourcePageContent(b,0).streams).toContain(stream);
 for(let i=1;i<4;i++)expect(sourcePageContent(b,i)).toEqual(sourcePageContent(a,i));
 const pages=await text(signed.bytes);
 expect(pages[0]).toContain('Original amount RM 2300.00');
 expect(pages[0]).toContain('Verified by Kevin');
 expect(pages[0]).toContain('Approved by James');
 expect(pages[0]).toContain('01/12/2026 13:03:20 MYT');
 expect(pages.slice(1).join(' ')).not.toContain('Approved by James');
 expect(await sealImageCount(signed.bytes)).toBeGreaterThan(0);
 const before=await raster(source),after=await raster(signed.bytes);
 let changed=0;
 for(let y=0;y<before.height;y++)for(let x=0;x<before.width;x++){
   const i=(y*before.width+x)*4;
   if(before.data.slice(i,i+4).some((value,channel)=>value!==after.data[i+channel])){
     if(x<=238*2 || y<=500*2 || Math.min(before.data[i],before.data[i+1],before.data[i+2])<230) throw Error('Changed original invoice content or wrong location');
     changed++;
   }
 }
 expect(changed).toBeGreaterThan(100);
});

it('retains the genuine historical second verifier, real dates, James and company seal on the original uploaded invoice',async()=>{
 const source=await invoiceFixture();
 const result=await supplierQuotationReviewedPdf(source,{...review,additionalVerifier:{key:'fikri',name:'Fikri',at:'2026-11-29T07:00:00Z',signature:ink}},'invoice',true);
 expect(result.placement).toBe('invoice-original');
 expect((await PDFDocument.load(result.bytes)).getPageCount()).toBe(4);
 const content=(await text(result.bytes))[0];
 expect(content).toContain('Kevin Lee');
 expect(content).toContain('Fikri');
 expect(content).toContain('Approved by James');
 expect(await sealImageCount(result.bytes)).toBeGreaterThan(0);
});

it('shows only genuine verifier in verified-only invoice preview, without approval or seal',async()=>{
 const source=await invoiceFixture();
 const result=await supplierQuotationReviewedPdf(source,{...review,approver:null},'invoice');
 expect((await PDFDocument.load(result.bytes)).getPageCount()).toBe(4);
 expect((await text(result.bytes))[0]).toContain('Pending James approval');
 expect((await text(result.bytes))[0]).not.toContain('Approved by James');
 expect(await sealImageCount(result.bytes)).toBe(0);
});

it('avoids a supplier graphic in the preferred first-page signature area',async()=>{
 const source=await invoiceFixture({scanned:true});
 const result=await supplierQuotationReviewedPdf(source,review,'invoice');
 expect(result.placement).toBe('invoice-original');
 const before=await raster(source),after=await raster(result.bytes);
 for(let y=0;y<before.height;y++)for(let x=0;x<before.width;x++){
   const i=(y*before.width+x)*4;
   if(Math.min(before.data[i],before.data[i+1],before.data[i+2])<230)
     if(before.data[i]!==after.data[i] || before.data[i+1]!==after.data[i+1] || before.data[i+2]!==after.data[i+2]) throw Error('Changed original graphic');
 }
});
it.each([{occupied:true},{rotated:true}])('blocks invoice stamping without a safe first-page area: %j',async options=>{
 await expect(supplierQuotationReviewedPdf(await invoiceFixture(options),review,'invoice')).rejects.toThrow('no safely verified space');
});
