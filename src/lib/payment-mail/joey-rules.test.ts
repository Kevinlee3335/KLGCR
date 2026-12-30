// @vitest-environment node
import {describe,it,expect} from 'vitest';
import {createHash} from 'node:crypto';
import {PDFDocument} from 'pdf-lib';
import {authenticatedJoey,parseJoeyReply,paymentForwardPdf} from './joey-rules';
import {joeyCanVerify,joeyInitialFields,joeyStatusText,joeyStatusTone} from './joey-status';
describe('Joey payment safety',()=>{
 it.each([['Received','received'],['Not Received','not_received'],['Received\n\nOn 30 Dec Joey wrote:\n> Not Received','received'],['Not Received.','not_received'],['not received yet','review'],['Received or Not Received','review'],['Received\nNot Received','review'],['> Received','review'],['','review']])('classifies %s', (body,expected)=>expect(parseJoeyReply(body)).toBe(expected));
 it.each([
 ['Yes, received it.\r\n\r\nthanks\r\nJoey\r\n\r\nOn 2026-12-30 15:20, KLG Campus Residence wrote:\r\n> Received or Not Received','received'],
 ['Received, thanks.','received'],['Yes, payment received.','received'],['Hi Kevin,\nWe have received the payment.\nBest regards,\nJoey','received'],
 ['Confirmed received.','received'],['No, not received.\nThanks,\nJoey','not_received'],['Payment has not been received.','not_received'],
 ['Yes, received it.\nBut not the full amount.','review'],['Received, but not confirmed.','review'],['Received only the proof.','review'],
 ['Not received yet','review'],['No, received it.','review'],['Yes, not received','review'],['Received?','review'],['Maybe received.','review'],
 ['Thanks\nJoey\nOn 2026-12-30, KLG wrote:\n> Received','review'],['Received\n--\nNot Received','review'],
 ['Received\nJoey\nNot received','review'],['Received\nPlease check another payment','review'],['Received or Not Received','review'],
 ])('recognizes only explicit natural direct replies: %s',(body,expected)=>expect(parseJoeyReply(body)).toBe(expected));
 it('requires exact sender and authenticated domain, rejects auto replies and spoofed domains',()=>{
  const auth='mx.google.com; dkim=pass; dmarc=pass (p=NONE) header.from=keanlenggroup.com';
  expect(authenticatedJoey('Joey <account1@keanlenggroup.com>',auth,'')).toBe(true);
  expect(authenticatedJoey('Joey <bad@example.com>',auth,'')).toBe(false);
  expect(authenticatedJoey('account1@keanlenggroup.com',auth.replace('dmarc=pass','dmarc=fail'),'')).toBe(false);
  expect(authenticatedJoey('account1@keanlenggroup.com',auth+'.evil.test','')).toBe(false);
  expect(authenticatedJoey('account1@keanlenggroup.com',auth,'auto-replied')).toBe(false);
 });
 it('recognizes the historically observed Joey sending relay only with both exact-envelope SPF and verified DKIM, not failing or spoofed mail',()=>{
  const auth='mx.google.com; dkim=pass header.i=@cpanelfilter.mschosting.com header.s=default; spf=pass (Google verified envelope) smtp.mailfrom=account1@keanlenggroup.com';
  const accepts=(value:string)=>authenticatedJoey('account1@keanlenggroup.com',value,'');
  expect(accepts(auth)).toBe(true);
  expect(accepts(auth+'; dmarc=fail header.from=keanlenggroup.com')).toBe(false);
  expect(accepts(auth.replace('spf=pass','spf=fail'))).toBe(false);
  expect(accepts(auth.replace('dkim=pass','dkim=fail'))).toBe(false);
  expect(accepts(auth.replace('cpanelfilter.mschosting.com','bad.test'))).toBe(false);
  expect(accepts(auth.replace('smtp.mailfrom=account1@keanlenggroup.com','smtp.mailfrom=other@keanlenggroup.com'))).toBe(false);
  expect(accepts(auth.replace('smtp.mailfrom=account1@keanlenggroup.com','smtp.mailfrom=account1@keanlenggroup.com.evil.test'))).toBe(false);
  expect(accepts(auth.replace('mx.google.com','untrusted.test'))).toBe(false);
 });
 it('keeps previously verified historical payments free of a new waiting status',()=>{
  const cutoff='2026-12-29T16:00:00.000Z';
  expect(joeyStatusText(joeyInitialFields(true,'verified',cutoff,cutoff))).toBeNull();
  expect(joeyStatusText(joeyInitialFields(true,'rejected',cutoff,cutoff))).toBeNull();
  expect(joeyStatusText(joeyInitialFields(true,'pending_verification','2026-12-29T15:59:59.999Z',cutoff))).toBeNull();
  expect(joeyStatusText(joeyInitialFields(true,'pending_verification',cutoff,cutoff))).toBe('Awaiting Joey Confirmation');
  expect(joeyStatusText(joeyInitialFields(true,'needs_review','2027-01-01T00:00:00Z',cutoff))).toBe('Awaiting Joey Confirmation');
  expect(joeyStatusText(joeyInitialFields(false,'pending_verification',cutoff,cutoff))).toBeNull();
 });
 it('keeps verification locked for waiting/not received/review and opens after confirmed sent',()=>{
  expect(joeyCanVerify({joey_enabled:true})).toBe(false);
  expect(joeyCanVerify({joey_enabled:true,joey_bank_state:'not_received',joey_forward_state:'sent'})).toBe(false);
  expect(joeyCanVerify({joey_enabled:true,joey_bank_state:'review',joey_forward_state:'sent'})).toBe(false);
  expect(joeyCanVerify({joey_enabled:true,joey_bank_state:'received',joey_forward_state:'sent'})).toBe(true);
  expect(joeyStatusText({joey_enabled:true,joey_bank_state:'not_received'})).toBe('Payment Not Received');
 });
 it('uses blue only for awaiting Joey, not other pending or exception statuses',()=>{
  expect(joeyStatusTone({joey_enabled:true,joey_bank_state:'awaiting',joey_forward_state:'sent'})).toBe('info');
  expect(joeyStatusTone({joey_enabled:true,joey_bank_state:'received',joey_forward_state:'sent'})).toBe('success');
  expect(joeyStatusTone({joey_enabled:true,joey_bank_state:'not_received',joey_forward_state:'sent'})).toBe('danger');
  expect(joeyStatusTone({joey_enabled:false,joey_bank_state:'awaiting'})).toBe('pending');
  expect(joeyStatusTone({joey_enabled:true,joey_bank_state:'review'})).toBe('pending');
  expect(joeyStatusTone({joey_enabled:true,joey_forward_state:'blocked'})).toBe('pending');
  expect(joeyStatusTone({joey_enabled:true,joey_forward_state:'uncertain'})).toBe('pending');
 });
 it('preserves one original PDF exactly, combines all original pages, rejects corrupt bytes',async()=>{
  const pdf=await PDFDocument.create();pdf.addPage();pdf.addPage();const bytes=Buffer.from(await pdf.save());
  const proof={bytes,mime:'application/pdf',hash:createHash('sha256').update(bytes).digest('hex')};
  expect(await paymentForwardPdf([proof])).toEqual(bytes);
  const combined=await paymentForwardPdf([proof,proof]);
  expect((await PDFDocument.load(combined)).getPageCount()).toBe(4);
  await expect(paymentForwardPdf([{...proof,hash:'0'.repeat(64)}])).rejects.toThrow();
  await expect(paymentForwardPdf([])).rejects.toThrow();
 });
});
