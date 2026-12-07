// @vitest-environment node
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { expect, it } from 'vitest';
import { unifiBillAccount, unifiBillingMonth, unifiFirstPage, unifiInvoiceDetails } from './unifi-invoice-pdf';

it('reads the billing month from an actual bill subject and ignores reminders and receipts', () => {
  expect(unifiBillingMonth('Your Unifi bill for Oct 2026 is ready! (Account No: 1234567890)')).toBe('2026-10');
  expect(unifiBillingMonth('YOUR UNIFI BILL IS ALMOST DUE')).toBeNull();
  expect(unifiBillingMonth('Payment Receipt')).toBeNull();
});

it('decrypts a bill with the confirmed account rule and keeps a readable, deterministic first page', async () => {
  const { PDFDocument: EncryptedPDFDocument, StandardFonts: Fonts } = await import('@cantoo/pdf-lib');
  const pdf = await EncryptedPDFDocument.create({ updateMetadata: false });
  const font = await pdf.embedFont(Fonts.Helvetica);
  const page = pdf.addPage();
  page.drawText('Here is a summary of your Dec-2026 Unifi bill.', { font });
  page.drawText('Bill No: INV123456', { font, y: 600 });
  page.drawText('Account No: 1234567890', { font, y: 500 });
  page.drawText('(Pay before 25 Dec 2026)', { font, y: 400 });
  pdf.addPage().drawText('Second page must not be filed', { font });
  pdf.encrypt({ userPassword: 'kho@7890', ownerPassword: 'synthetic-owner', algorithm: 'RC4-128', allowWeakCryptography: true });
  const encrypted = await pdf.save();
  const subject = 'Your Unifi bill for Dec 2026 is ready! (Account No: 1234567890)';
  const account = unifiBillAccount(subject);
  expect(account).toBe('1234567890');
  expect(unifiBillAccount('Your Unifi bill for Dec 2026 is ready!')).toBeNull();
  expect(unifiBillAccount('(Account No: 12345678901)')).toBeNull();
  const first = await unifiFirstPage(encrypted, account);
  expect(await unifiFirstPage(encrypted, account)).toEqual(first);
  expect((await PDFDocument.load(first)).getPageCount()).toBe(1);
  expect(await unifiInvoiceDetails(first)).toEqual({ period: '2026-12', invoiceNumber: 'INV123456', accountNumber: '1234567890', dueDate: '2026-12-25' });
  await expect(unifiFirstPage(encrypted, '1234567891')).rejects.toThrow('could not be unlocked');
  await expect(unifiFirstPage(encrypted)).rejects.toThrow('Use an unlocked PDF');
  await expect(unifiFirstPage(Buffer.from('%PDF-corrupt'), account)).rejects.toThrow('could not be unlocked');
});

it('saves exactly the first page with the invoice details and a stable file hash', async () => {
  const original = await PDFDocument.create();
  const font = await original.embedFont(StandardFonts.Helvetica);
  const first = original.addPage();
  first.drawText('Here is a summary of your Nov-2026 Unifi bill.', { font });
  first.drawText('Bill No: INV123456', { font, y: 600 });
  first.drawText('Account No: 1234567890', { font, y: 500 });
  first.drawText('(Pay before 1 Dec 2026)', { font, y: 400 });
  original.addPage().drawText('Do not archive this page', { font });
  const bytes = await original.save();
  const page = await unifiFirstPage(bytes);

  expect((await PDFDocument.load(page)).getPageCount()).toBe(1);
  expect(await unifiInvoiceDetails(page)).toEqual({
    period: '2026-11', invoiceNumber: 'INV123456', accountNumber: '1234567890', dueDate: '2026-12-01',
  });
  expect(await unifiFirstPage(bytes)).toEqual(page);
  await expect(unifiFirstPage(new Uint8Array())).rejects.toThrow('Choose a valid TM Unifi PDF');
});
