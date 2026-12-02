import fontkit from '@pdf-lib/fontkit';
import 'regenerator-runtime/runtime';
import { PDFArray, PDFDict, PDFDocument, PDFRawStream, PDFRef, PDFStream, degrees, rgb, type PDFFont, type PDFImage, type PDFPage, type PDFEmbeddedPage, type PDFObject } from 'pdf-lib';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import sharp from 'sharp';
import { validPaymentListMonth, paymentListMonthLabel, paymentListDate } from './membership-payment-list';

export type PaymentEvidenceSource = { bytes: Uint8Array; mimeType?: string };
export type PaymentEvidenceEntry = {
  id: string; full_name: string; receipt_no: string; collected_on: string;
  amount: number | null; member_reference: string; kind?: string | null;
  originalReceipt: PaymentEvidenceSource | null; paymentProof: PaymentEvidenceSource | null;
};
export const paymentEvidencePdfLimits = {
  sourceBytes: 12 * 1024 * 1024, totalInputBytes: 96 * 1024 * 1024,
  outputBytes: 10 * 1024 * 1024, sourcePages: 20, entries: 500,
} as const;

type Box = { x: number; y: number; width: number; height: number };
type EmbeddedSource = { image?: PDFImage; page?: PDFEmbeddedPage; rotation: number; width: number; height: number };
const margin = 30, W = 595.28, H = 841.89;
const ink = rgb(.14, .14, .13), muted = rgb(.40, .40, .38), gold = rgb(.79, .69, .43), rule = rgb(.84, .82, .77);
const clean = (value: string) => value.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Natural token ordering keeps KLGCR/2600009 before KLGCR/2600010, without numeric precision loss. */
export function comparePaymentEvidenceReceipts(a: Pick<PaymentEvidenceEntry, 'receipt_no' | 'id'>, b: Pick<PaymentEvidenceEntry, 'receipt_no' | 'id'>) {
  const first = clean(a.receipt_no), second = clean(b.receipt_no);
  if (!first || !second) return first ? -1 : second ? 1 : a.id.localeCompare(b.id);
  return first.localeCompare(second, 'en', { numeric: true, sensitivity: 'base' }) || a.id.localeCompare(b.id);
}

/**
 * Each original receipt carries the same company letterhead. pdf-lib copies its
 * compressed image/font streams again for every separate source PDF. Reuse only
 * byte-identical streams with the exact same dictionary (including target refs),
 * then rewrite references; keep every page's original vector content untouched.
 */
async function deduplicateStreams(pdf: PDFDocument) {
  await pdf.flush();
  const streams = new Map<string, PDFRef>(), replacements = new Map<PDFRef, PDFRef>();
  for (const [ref, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    const key = createHash('sha256').update(object.dict.toString()).update('\0').update(object.contents).digest('hex');
    const existing = streams.get(key);
    if (existing) replacements.set(ref, existing);
    else streams.set(key, ref);
  }
  if (!replacements.size) return;
  const visited = new Set<PDFObject>();
  function rewrite(object: PDFObject): PDFObject {
    if (object instanceof PDFRef) return replacements.get(object) ?? object;
    if (visited.has(object)) return object;
    visited.add(object);
    if (object instanceof PDFStream) rewrite(object.dict);
    else if (object instanceof PDFDict) {
      for (const [key, value] of object.entries()) object.set(key, rewrite(value));
    } else if (object instanceof PDFArray) {
      for (let index = 0; index < object.size(); index++) object.set(index, rewrite(object.get(index)));
    }
    return object;
  }
  for (const [, object] of pdf.context.enumerateIndirectObjects()) rewrite(object);
  for (const ref of replacements.keys()) pdf.context.delete(ref);
}

/** Inbound files only: no fetching, media URLs, management tokens or student-card photographs. */
export async function membershipPaymentEvidencePdf(input: { month: string; entries: PaymentEvidenceEntry[]; category?: 'rental' | 'utility' }): Promise<Buffer> {
  if (!validPaymentListMonth(input.month) || !/^20\d{2}-/.test(input.month)) throw new Error('Invalid payment evidence month.');
  if (input.entries.length > paymentEvidencePdfLimits.entries) throw new Error('Split this month into smaller payment evidence batches.');
  const seen = new Set<string>();
  let inputBytes = 0;
  for (const entry of input.entries) {
    if (!entry.id || seen.has(entry.id)) throw new Error('Duplicate or missing payment evidence identity.');
    seen.add(entry.id);
    if (!clean(entry.full_name) || !/^\d{4}-\d{2}-\d{2}$/.test(entry.collected_on)) throw new Error('Payment evidence details are incomplete.');
    const date = new Date(`${entry.collected_on}T12:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== entry.collected_on) throw new Error('Invalid payment evidence date.');
    if (entry.amount !== null && (!Number.isFinite(entry.amount) || entry.amount < 0)) throw new Error('Invalid payment evidence amount.');
    for (const source of [entry.originalReceipt, entry.paymentProof]) {
      if (!source) continue;
      if (!source.bytes.byteLength || source.bytes.byteLength > paymentEvidencePdfLimits.sourceBytes) throw new Error('Payment evidence source is empty or exceeds the file limit.');
      inputBytes += source.bytes.byteLength;
    }
  }
  if (inputBytes > paymentEvidencePdfLimits.totalInputBytes) throw new Error('Split this month into smaller payment evidence batches.');
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Monthly Payment Supporting Documents - ${paymentListMonthLabel(input.month)}`);
  pdf.setAuthor('KLG Campus Residence Management');
  const documentDate = new Date(`${input.month}-01T00:00:00Z`);
  pdf.setCreationDate(documentDate);
  pdf.setModificationDate(documentDate);
  pdf.setSubject(input.category ? 'Official receipts and payment proofs for monthly accounts reconciliation' : 'Official receipts and student-uploaded payment proofs for monthly accounts reconciliation');
  const proofLabel = input.category ? 'PAYMENT PROOF' : 'STUDENT-UPLOADED PAYMENT PROOF';
  pdf.registerFontkit({ create(bytes: Uint8Array) {
    const face = fontkit.create(bytes) as ReturnType<typeof fontkit.create> & { 'CFF '?: { length: number; offSize: number } };
    const cff = face['CFF '];
    if (bytes[0] === 0x4f && bytes[1] === 0x54 && bytes[2] === 0x54 && bytes[3] === 0x4f && cff && cff.length > 4 && cff.offSize >= 1 && cff.offSize <= 4) cff.length = cff.offSize;
    return face;
  } });
  const [regularBytes, boldBytes] = await Promise.all(['regular.ttf', 'bold.ttf'].map(name => readFile(join(process.cwd(), 'src/lib/finance-fonts', name))));
  const regular = await pdf.embedFont(regularBytes, { subset: true }), bold = await pdf.embedFont(boldBytes, { subset: true });
  const regularCharacters = new Set(regular.getCharacterSet()), boldCharacters = new Set(bold.getCharacterSet());
  const values = input.entries.flatMap(entry => [entry.full_name, entry.receipt_no, entry.member_reference]);
  const missing = values.flatMap(value => [...clean(value)].filter(char => !regularCharacters.has(char.codePointAt(0)!)));
  const fallbacks: { font: PDFFont; characters: Set<number> }[] = [];
  if (missing.some(char => /\p{Script=Tamil}/u.test(char))) {
    const font = await pdf.embedFont(await readFile(join(process.cwd(), 'src/lib/finance-fonts/NotoSerifTamil-Regular.ttf')), { subset: true });
    fallbacks.push({ font, characters: new Set(font.getCharacterSet()) });
  }
  if (missing.some(char => !/\p{Script=Tamil}/u.test(char))) {
    const font = await pdf.embedFont(brotliDecompressSync(await readFile(join(process.cwd(), 'src/lib/finance-fonts/NotoSansCJKsc-Regular.otf.br'))), { subset: true });
    fallbacks.push({ font, characters: new Set(font.getCharacterSet()) });
  }
  function units(value: string) {
    const result: string[] = [];
    for (const { segment } of graphemes.segment(clean(value))) {
      if (result.length && /\u0bcd[\u200c\u200d]*$/u.test(result.at(-1)!) && /^[\u0b95-\u0bb9]/u.test(segment)) result[result.length - 1] += segment;
      else result.push(segment);
    }
    return result;
  }
  function runs(value: string, strong = false) {
    const result: { value: string; font: PDFFont }[] = [];
    for (const segment of units(value)) {
      const codes = [...segment].map(char => char.codePointAt(0)!);
      const supported = (available: Set<number>) => codes.every(code => available.has(code) || /\p{Default_Ignorable_Code_Point}/u.test(String.fromCodePoint(code)));
      const font = supported(strong ? boldCharacters : regularCharacters) ? strong ? bold : regular : fallbacks.find(item => supported(item.characters))?.font;
      if (!font) throw new Error('Unsupported character in payment evidence details.');
      const previous = result.at(-1);
      if (previous?.font === font) previous.value += segment;
      else result.push({ value: segment, font });
    }
    return result;
  }
  const widthOf = (value: string, size: number, strong = false) => runs(value, strong).reduce((total, run) => total + run.font.widthOfTextAtSize(run.value, size), 0);
  function text(page: PDFPage, value: string, x: number, y: number, size = 9, strong = false, color = ink) {
    for (const run of runs(value, strong)) { page.drawText(run.value, { x, y, size, font: run.font, color }); x += run.font.widthOfTextAtSize(run.value, size); }
  }
  function wrap(value: string, width: number, size: number, strong = false) {
    const lines: string[] = []; let line = '';
    for (const unit of units(value)) {
      if (line && widthOf(line + unit, size, strong) > width) { lines.push(line.trimEnd()); line = ''; }
      line += unit;
    }
    if (line) lines.push(line.trim());
    return lines.length ? lines : [''];
  }
  function header(entry?: PaymentEvidenceEntry, continued = false) {
    const page = pdf.addPage([W, H]);
    page.drawRectangle({ x: 0, y: H - 82, width: W, height: 82, color: ink });
    text(page, 'KLG CAMPUS RESIDENCE', margin, H - 28, 10, true, gold);
    text(page, 'Monthly Payment Supporting Documents', margin, H - 51, 17, true, rgb(1, 1, 1));
    text(page, `${paymentListMonthLabel(input.month)} | ${input.category === 'rental' ? 'RENTAL | ' : input.category === 'utility' ? 'UTILITIES | ' : ''}ACCOUNTS COPY FOR JOEY${continued ? ' | CONTINUED' : ''}`, margin, H - 68, 8, false, rgb(.84, .83, .80));
    if (!entry) return { page, bottom: H - 110 };
    const nameLines = wrap(entry.full_name, W - 2 * margin, 12, true);
    if (nameLines.length > 5) throw new Error('Payment evidence name is too long to fit safely.');
    let y = H - 106;
    for (const line of nameLines) { text(page, line, margin, y, 12, true); y -= 15; }
    const receiptLines = wrap(`Receipt No. ${entry.receipt_no || 'Not recorded'}`, 295, 9, true);
    const referenceLines = wrap(`${input.category ? 'Account / Invoices' : 'Room / Member No.'} ${entry.member_reference || 'Not recorded'}`, 295, 9);
    if (receiptLines.length > 3 || referenceLines.length > 4) throw new Error('Payment evidence details are too long to fit safely.');
    for (let n = 0; n < receiptLines.length; n++) text(page, receiptLines[n], margin, y - n * 12, 9, true);
    text(page, `Receipt date  ${paymentListDate(entry.collected_on)}`, 342, y, 9);
    y -= Math.max(1, receiptLines.length) * 12 + 4;
    for (let n = 0; n < referenceLines.length; n++) text(page, referenceLines[n], margin, y - n * 12, 9);
    text(page, entry.amount === null ? 'Amount  Not recorded' : `Amount  RM ${entry.amount.toFixed(2)}`, 342, y, 9, true);
    y -= referenceLines.length * 12 + 4;
    const purpose = input.category === 'rental' ? 'Rental payment' : input.category === 'utility' ? 'Utilities payment' : entry.kind === 'access_card_deposit' ? 'Access card deposit' : entry.kind === 'registration' ? 'Gym registration' : entry.kind === 'renewal' ? 'Gym renewal' : 'Gym membership payment';
    text(page, `Purpose  ${purpose}`, margin, y, 9);
    y -= 12;
    page.drawLine({ start: { x: margin, y }, end: { x: W - margin, y }, thickness: .6, color: rule });
    return { page, bottom: y };
  }
  async function embed(source: PaymentEvidenceSource | null): Promise<EmbeddedSource[]> {
    if (!source) return [];
    const bytes = source.bytes, signature = Buffer.from(bytes.subarray(0, 12));
    if (signature.subarray(0, 5).toString() === '%PDF-') {
      const original = await PDFDocument.load(bytes, { updateMetadata: false });
      if (original.isEncrypted || !original.getPageCount() || original.getPageCount() > paymentEvidencePdfLimits.sourcePages) throw new Error('Payment evidence PDF is encrypted, empty or exceeds the page limit.');
      const result: EmbeddedSource[] = [];
      for (const page of original.getPages()) {
        const crop = page.getCropBox(), rotation = ((page.getRotation().angle % 360) + 360) % 360;
        if (![0, 90, 180, 270].includes(rotation) || !Number.isFinite(crop.width) || !Number.isFinite(crop.height) || crop.width <= 0 || crop.height <= 0) throw new Error('Payment evidence PDF has invalid page geometry.');
        const embedded = await pdf.embedPage(page, { left: crop.x, bottom: crop.y, right: crop.x + crop.width, top: crop.y + crop.height });
        result.push({ page: embedded, rotation, width: rotation % 180 ? crop.height : crop.width, height: rotation % 180 ? crop.width : crop.height });
      }
      return result;
    }
    const png = signature[0] === 0x89 && signature.subarray(1, 4).toString() === 'PNG';
    const jpg = signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff;
    const webp = signature.subarray(0, 4).toString() === 'RIFF' && signature.subarray(8, 12).toString() === 'WEBP';
    if (!png && !jpg && !webp) throw new Error('Payment evidence must be a valid PDF, JPG, PNG or WebP file.');
    // Validate decoded dimensions and honor phone-photo EXIF orientation. Bound
    // decoded pixels and resize only large photographs for an emailable export.
    const image = sharp(Buffer.from(bytes), { limitInputPixels: 40_000_000, failOn: 'error' });
    const metadata = await image.metadata();
    if (!metadata.width || !metadata.height || (metadata.pages ?? 1) > 1) throw new Error('Payment evidence image is empty or animated.');
    const normalized = await image.rotate().resize({ width: 1800, height: 2400, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer();
    const embedded = await pdf.embedJpg(normalized);
    return [{ image: embedded, rotation: 0, width: embedded.width, height: embedded.height }];
  }
  function draw(page: PDFPage, source: EmbeddedSource | undefined, box: Box, missingLabel: string) {
    if (!source) {
      page.drawRectangle({ ...box, color: rgb(.97, .965, .95), borderColor: rule, borderWidth: .5 });
      text(page, missingLabel, box.x + 16, box.y + box.height / 2 + 7, 11, true);
      text(page, 'No original file is recorded for this payment.', box.x + 16, box.y + box.height / 2 - 12, 9, false, muted);
      return;
    }
    const scale = Math.min(box.width / source.width, box.height / source.height);
    const width = source.width * scale, height = source.height * scale;
    const x = box.x + (box.width - width) / 2, y = box.y + (box.height - height) / 2;
    if (source.image) page.drawImage(source.image, { x, y, width, height });
    else if (source.page) {
      const r = source.rotation;
      page.drawPage(source.page, { x: x + (r === 180 || r === 270 ? width : 0), y: y + (r === 90 || r === 180 ? height : 0), width: source.page.width * scale, height: source.page.height * scale, rotate: degrees(r === 90 ? -90 : r === 270 ? 90 : r) });
    }
  }
  for (const entry of [...input.entries].sort(comparePaymentEvidenceReceipts)) {
    const receipts = await embed(entry.originalReceipt), proofs = await embed(entry.paymentProof);
    const { page, bottom } = header(entry);
    const receiptTop = bottom - 28, receiptHeight = Math.min(348, (bottom - 100) * .56);
    text(page, '01  ORIGINAL RECEIPT', margin, receiptTop + 9, 10, true);
    draw(page, receipts[0], { x: margin, y: receiptTop - receiptHeight, width: W - 2 * margin, height: receiptHeight }, 'Original receipt unavailable');
    const proofTop = receiptTop - receiptHeight - 28;
    text(page, `02  ${proofLabel}`, margin, proofTop + 9, 10, true);
    draw(page, proofs[0], { x: margin, y: 67, width: W - 2 * margin, height: proofTop - 67 }, 'Payment proof unavailable');
    // Every additional source page is embedded visibly, never reduced to a link
    // or silently omitted. Main-page evidence remains one member/payment/page.
    const additional = [...receipts.slice(1).map((source, index) => ({ source, label: `ORIGINAL RECEIPT - SOURCE PAGE ${index + 2} OF ${receipts.length}` })), ...proofs.slice(1).map((source, index) => ({ source, label: `${proofLabel} - SOURCE PAGE ${index + 2} OF ${proofs.length}` }))];
    if (additional.length) text(page, `${additional.length} additional source page(s) follow for this receipt.`, margin, 54, 8, false, muted);
    for (const extra of additional) {
      const continued = header(entry, true);
      text(continued.page, extra.label, margin, continued.bottom - 22, 10, true);
      draw(continued.page, extra.source, { x: margin, y: 62, width: W - 2 * margin, height: continued.bottom - 96 }, 'Evidence unavailable');
    }
  }
  if (!input.entries.length) {
    const { page } = header();
    text(page, 'No payments in this monthly payment list.', margin, H - 120, 12, true);
  }
  const pages = pdf.getPages();
  pages.forEach((page, index) => {
    page.drawLine({ start: { x: margin, y: 45 }, end: { x: W - margin, y: 45 }, thickness: .6, color: rule });
    text(page, 'Receipt number order | Monthly accounts supporting documents', margin, 30, 8, false, muted);
    text(page, `${index + 1} / ${pages.length}`, W - 72, 30, 8, false, muted);
  });
  await deduplicateStreams(pdf);
  const output = Buffer.from(await pdf.save());
  if (output.byteLength > paymentEvidencePdfLimits.outputBytes) throw new Error('Split this month into smaller payment evidence batches to meet the email attachment limit.');
  return output;
}
