// @vitest-environment node
import { PDFDocument, PDFName, PDFRawStream, StandardFonts, degrees } from 'pdf-lib';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';
import { financialPdf, type OfficialReceipt } from './official-receipt';
import { comparePaymentEvidenceReceipts, membershipPaymentEvidencePdf, paymentEvidencePdfLimits, type PaymentEvidenceEntry } from './membership-payment-evidence-pdf';

async function document(label: string, pages = 1, rotation = 0) {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < pages; index++) {
    const page = pdf.addPage([500, 300]);
    if (rotation) page.setRotation(degrees(rotation));
    page.drawText(`${label} PAGE ${index + 1}`, { x: 20, y: 260, size: 16, font });
    page.drawText('BOTTOM ORIGINAL CONTENT KEPT', { x: 20, y: 20, size: 12, font });
    page.node.set(PDFName.of('Annots'), pdf.context.obj([{ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 100, 100], A: { S: 'URI', URI: 'https://secret.example.invalid/private-management-token' } }]));
  }
  return pdf.save();
}
const entry = (overrides: Partial<PaymentEvidenceEntry> = {}): PaymentEvidenceEntry => ({
  id: 'payment-1', full_name: 'Member Example', receipt_no: 'KLGCR/2600001',
  collected_on: '2026-12-01', amount: 40, member_reference: 'A101', kind: 'renewal',
  originalReceipt: null, paymentProof: null, ...overrides,
});
async function extract(bytes: Uint8Array) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: true });
  try {
    const pdf = await task.promise, result: { text: string; positions: { value: string; x: number; y: number }[] }[] = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index), content = await page.getTextContent();
      const items = content.items.filter(item => 'str' in item);
      result.push({ text: items.map(item => item.str).join(' ').replace(/\s+/g, ' '), positions: items.map(item => ({ value: item.str, x: item.transform[4], y: item.transform[5] })) });
    }
    return result;
  } finally { await task.destroy(); }
}

it('embeds the complete original receipt and uploaded proof on the member page, without link annotations', async () => {
  const original = await document('GENUINE RECEIPT'), proof = await document('UPLOADED BANK PROOF');
  const originalCopy = new Uint8Array(original), proofCopy = new Uint8Array(proof);
  const bytes = await membershipPaymentEvidencePdf({ month: '2026-12', entries: [entry({ originalReceipt: { bytes: original }, paymentProof: { bytes: proof } })] });
  const pages = await extract(bytes);
  expect(pages).toHaveLength(1);
  expect(pages[0].text).toContain('Member Example');
  expect(pages[0].text).toContain('KLGCR/2600001');
  expect(pages[0].text).toContain('Amount RM 40.00');
  expect(pages[0].text).toContain('GENUINE RECEIPT PAGE 1');
  expect(pages[0].text).toContain('UPLOADED BANK PROOF PAGE 1');
  expect(pages[0].text.match(/BOTTOM ORIGINAL CONTENT KEPT/g)).toHaveLength(2);
  expect(pages[0].text).not.toContain('unavailable');
  expect(pages[0].text).not.toContain('private-management-token');
  const output = await PDFDocument.load(bytes);
  expect(output.getPage(0).node.Annots()?.size() ?? 0).toBe(0);
  expect(original).toEqual(originalCopy); expect(proof).toEqual(proofCopy);
  for (const position of pages[0].positions) { expect(position.x).toBeGreaterThanOrEqual(0); expect(position.x).toBeLessThan(595.3); expect(position.y).toBeGreaterThan(0); expect(position.y).toBeLessThan(842); }
});

it('sorts all member pages in natural receipt-number order and retains missing original/proof evidence as visible notices', async () => {
  const entries = [entry({ id: 'ten', full_name: 'Tenth', receipt_no: 'KLGCR/2600010' }), entry({ id: 'missing', full_name: 'Missing', receipt_no: '' }), entry({ id: 'two', full_name: 'Second', receipt_no: 'KLGCR/2600002' })];
  const pages = await extract(await membershipPaymentEvidencePdf({ month: '2026-12', entries }));
  expect(pages.map(page => page.text.match(/Tenth|Second|Missing/)?.[0])).toEqual(['Second', 'Tenth', 'Missing']);
  for (const page of pages) { expect(page.text).toContain('Original receipt unavailable'); expect(page.text).toContain('Payment proof unavailable'); }
  expect(entries[0].id).toBe('ten');
  expect(comparePaymentEvidenceReceipts({ receipt_no: 'KLGCR/9', id: 'x' }, { receipt_no: 'KLGCR/10', id: 'y' })).toBeLessThan(0);
});

it('retains every page of multi-page source documents as visibly labelled continuation sheets', async () => {
  const receipt = await document('ORIGINAL RECEIPT', 2), proof = await document('PROOF', 3);
  const result = await extract(await membershipPaymentEvidencePdf({ month: '2026-12', entries: [entry({ originalReceipt: { bytes: receipt }, paymentProof: { bytes: proof } })] }));
  expect(result).toHaveLength(4);
  expect(result[0].text).toContain('ORIGINAL RECEIPT PAGE 1'); expect(result[0].text).toContain('PROOF PAGE 1');
  expect(result[0].text).toContain('3 additional source page(s)');
  expect(result[1].text).toContain('ORIGINAL RECEIPT - SOURCE PAGE 2 OF 2');
  expect(result[1].text).toContain('ORIGINAL RECEIPT PAGE 2');
  expect(result[2].text).toContain('STUDENT-UPLOADED PAYMENT PROOF - SOURCE PAGE 2 OF 3');
  expect(result[2].text).toContain('PROOF PAGE 2'); expect(result[3].text).toContain('PROOF PAGE 3');
  for (const page of result) expect(page.text).toContain('KLGCR/2600001');
});

it.each(['png', 'jpeg', 'webp'] as const)('decodes and embeds %s image proof by actual bytes, independently of its MIME label', async format => {
  const image = await sharp({ create: { width: 240, height: 800, channels: 3, background: '#94531d' } }).toFormat(format).toBuffer();
  const bytes = await membershipPaymentEvidencePdf({ month: '2026-12', entries: [entry({ originalReceipt: { bytes: await document('RECEIPT') }, paymentProof: { bytes: image, mimeType: 'application/octet-stream' } })] });
  const pdf = await PDFDocument.load(bytes);
  const images = pdf.context.enumerateIndirectObjects().filter(([, object]) => object instanceof PDFRawStream && object.dict.get(PDFName.of('Subtype'))?.toString() === '/Image');
  expect(images.length).toBeGreaterThan(0);
  expect((await extract(bytes))[0].text).not.toContain('Payment proof unavailable');
});

it.each([90, 180, 270])('respects a %i degree rotated original PDF and keeps its text inside the evidence page', async rotation => {
  const bytes = await membershipPaymentEvidencePdf({ month: '2026-12', entries: [entry({ originalReceipt: { bytes: await document('ROTATED ORIGINAL', 1, rotation) } })] });
  const pages = await extract(bytes);
  expect(pages[0].text).toContain('ROTATED ORIGINAL PAGE 1');
  for (const item of pages[0].positions) { expect(item.x).toBeGreaterThanOrEqual(0); expect(item.x).toBeLessThan(595.3); expect(item.y).toBeGreaterThan(0); expect(item.y).toBeLessThan(842); }
});

it('keeps long and non-Latin member identities visible and inside the page', async () => {
  const name = '会员陈明 ' + 'Very long name '.repeat(7);
  const bytes = await membershipPaymentEvidencePdf({ month: '2026-12', entries: [entry({ full_name: name, member_reference: 'GYM-123456789 '.repeat(6) })] });
  const result = await extract(bytes);
  expect(result[0].text.replace(/\s/g, '')).toContain(name.replace(/\s/g, ''));
  for (const item of result[0].positions) { expect(item.x).toBeGreaterThanOrEqual(0); expect(item.x).toBeLessThan(595.3); expect(item.y).toBeGreaterThan(0); }
});

it('produces byte-identical output for retries of the same snapshot and source files', async () => {
  const input = { month: '2026-12', entries: [entry({ originalReceipt: { bytes: await document('RECEIPT') } })] };
  expect(await membershipPaymentEvidencePdf(input)).toEqual(await membershipPaymentEvidencePdf(input));
});

it('creates a clear empty-month document rather than an invalid zero-page PDF', async () => {
  const result = await extract(await membershipPaymentEvidencePdf({ month: '2026-12', entries: [] }));
  expect(result).toHaveLength(1); expect(result[0].text).toContain('No payments in this monthly payment list.');
});

it('fails visibly for corrupt, unsupported, excessive and mismatched input rather than omitting evidence', async () => {
  const build = (entries: PaymentEvidenceEntry[], month = '2026-12') => membershipPaymentEvidencePdf({ month, entries });
  await expect(build([entry({ paymentProof: { bytes: Buffer.from('not-a-pdf'), mimeType: 'application/pdf' } })])).rejects.toThrow('valid');
  await expect(build([entry({ paymentProof: { bytes: Buffer.from('%PDF-invalid') } })])).rejects.toThrow();
  await expect(build([entry({ paymentProof: { bytes: new Uint8Array(paymentEvidencePdfLimits.sourceBytes + 1) } })])).rejects.toThrow('limit');
  await expect(build([entry(), entry()])).rejects.toThrow('Duplicate');
  await expect(build([entry({ collected_on: '2026-02-31' })])).rejects.toThrow('date');
  await expect(build([entry({ amount: NaN })])).rejects.toThrow('amount');
  await expect(build([entry()], '2026-13')).rejects.toThrow('month');
  await expect(build(Array.from({ length: 501 }, (_, n) => entry({ id: String(n) })))).rejects.toThrow('batches');
  await expect(build([entry({ paymentProof: { bytes: await document('EXCESSIVE', 21) } })])).rejects.toThrow('page limit');
});

it('keeps final attachment hashes stable when the existing receipt generator runs on different retry dates', async () => {
  const receipt: OfficialReceipt = { id: 'receipt', receipt_no: 'KLGCR/2600001', kind: 'membership', paid_on: '2026-12-01', payer: 'Retry Example', email: 'test@example.invalid', amount: 40, description: 'Gym renewal - 2026-12', bank_reference: '', proof_path: null, emailed_at: null, email_error: null };
  try {
    vi.setSystemTime(new Date('2027-01-01T01:00:00Z'));
    const firstSource = await financialPdf({ receipt });
    const first = await membershipPaymentEvidencePdf({ month: '2026-12', entries: [entry({ originalReceipt: { bytes: firstSource } })] });
    vi.setSystemTime(new Date('2027-01-02T01:00:00Z'));
    const retrySource = await financialPdf({ receipt });
    const retry = await membershipPaymentEvidencePdf({ month: '2026-12', entries: [entry({ originalReceipt: { bytes: retrySource } })] });
    expect(firstSource.equals(retrySource)).toBe(false);
    expect(first.equals(retry)).toBe(true);
  } finally { vi.useRealTimers(); }
});

it('fits a real-renderer 30-member month by reusing only identical original image/font streams while retaining every receipt and proof', async () => {
  const proof = await document('STUDENT UPLOADED BANK PROOF');
  const entries: PaymentEvidenceEntry[] = [];
  for (let index = 1; index <= 30; index++) {
    const receipt: OfficialReceipt = { id: `receipt-${index}`, receipt_no: `KLGCR/${String(2600000 + index)}`, kind: 'gym', paid_on: '2026-11-01', payer: `ORIGINAL MEMBER ${String(index).padStart(2, '0')}`, email: 'test@example.invalid', amount: 40, description: 'Gym renewal - 2026-11', bank_reference: 'SYNTHETIC', proof_path: null, emailed_at: null, email_error: null };
    entries.push(entry({ id: receipt.id, receipt_no: receipt.receipt_no, full_name: receipt.payer, collected_on: receipt.paid_on, originalReceipt: { bytes: await financialPdf({ receipt }) }, paymentProof: { bytes: proof } }));
  }
  expect(entries.reduce((total, entry) => total + entry.originalReceipt!.bytes.byteLength, 0)).toBeGreaterThan(paymentEvidencePdfLimits.outputBytes);
  const result = await membershipPaymentEvidencePdf({ month: '2026-11', entries });
  expect(result.byteLength).toBeLessThan(2 * 1024 * 1024);
  const pages = await extract(result);
  expect(pages).toHaveLength(30);
  for (const [index, page] of pages.entries()) {
    const name = `ORIGINAL MEMBER ${String(index + 1).padStart(2, '0')}`;
    expect(page.text.split(name)).toHaveLength(3); // page details + original receipt
    expect(page.text).toContain(`KLGCR/${2600001 + index}`);
    expect(page.text).toContain('STUDENT UPLOADED BANK PROOF PAGE 1');
    expect(page.text).toContain('BANK TRANSFER');
    expect(page.text).toContain('Authorised Signature');
  }
  const pdf = await PDFDocument.load(result);
  const images = pdf.context.enumerateIndirectObjects().filter(([, object]) => object instanceof PDFRawStream && object.dict.get(PDFName.of('Subtype'))?.toString() === '/Image');
  expect(images).toHaveLength(1); // exact original company letterhead, reused
  expect(await membershipPaymentEvidencePdf({ month: '2026-11', entries })).toEqual(result);
}, 30000);

it.each(['rental','utility'] as const)('reuses the approved layout for %s without gym/student labels', async category => {
 const pages=await extract(await membershipPaymentEvidencePdf({month:'2026-12',category,entries:[entry({full_name:'Tenant Company',member_reference:'2026-11 - INV1; 2026-12 - INV2'})]}));
 expect(pages).toHaveLength(1);expect(pages[0].text).toContain(category==='rental'?'RENTAL':'UTILITIES');
 expect(pages[0].text).toContain('Account / Invoices');expect(pages[0].text).toContain('INV1');expect(pages[0].text).toContain('INV2');
 expect(pages[0].text).toContain('02 PAYMENT PROOF');expect(pages[0].text).not.toContain('STUDENT');expect(pages[0].text).not.toContain('Gym');
});
