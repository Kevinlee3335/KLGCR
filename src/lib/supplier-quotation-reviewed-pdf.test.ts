// @vitest-environment node
import { decodePDFRawStream, degrees, PDFArray, PDFDocument, PDFName, PDFRawStream, StandardFonts } from 'pdf-lib';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { sampleSignaturePng } from '@/test/signature-image';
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
async function mfeForm(options: { shiftedAnchor?: boolean; occupied?: 'text' | 'image' | 'rectangle' } = {}) {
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
