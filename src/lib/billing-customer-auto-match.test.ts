import {expect, it} from 'vitest';
import {matchCustomerInvoicePages, type ExtractedInvoices} from './billing-customer-auto-match';
import type {CustomerInvoiceCatalog} from './billing-customer-invoices';
const account = (name: string, kind: 'rental'|'utility', index = 0): CustomerInvoiceCatalog['accounts'][number] =>
  ({id: 'run', index, kind, name, billNo: 'APPROVED', amount: 800, email: 'registered@example.test', packaged: false});
const page = (page: number, kind: 'rental'|'utility' = 'rental', company = 'MITSUYA SDN. BHD.'): ExtractedInvoices['pages'][number] =>
  ({page, kind, company, amount: 800, period: '2026-12', invoiceNo: `KH/2612-${page}`, confidence: 'high', note: ''});
it('matches physical pages across a combined scan, retains official numbers and only uses registered email', () => {
  const result = matchCustomerInvoicePages({pages: [page(1), page(8, 'utility')]}, 8, '2026-12', [account('MITSUYA SDN BHD', 'rental'), account('MITSUYA SDN BHD (130728-A)', 'utility')]);
  expect(result.groups).toEqual([{company:'MITSUYA SDN BHD', email:'registered@example.test', reasons:[],
    rental:{runId:'run', lineIndex:0, page:1, invoiceNo:'KH/2612-1'}, utility:{runId:'run', lineIndex:0, page:8, invoiceNo:'KH/2612-8'}}]);
  expect(result.issues).toHaveLength(6);
});
it.each([
  ['MMF CARE ENTERPRISE', 'MMF CAFÉ ENTERPRISE'],
  ['NORHERNANY DISTRIBUTION SDN BHD', 'NORHENANY DISTRIBUTION SDN BHD'],
  ['VS VENDING (M) SDN BHD', 'VS VENDING MALAYSIA SDN BHD'],
  ['FAIZ EKHWAN BIN JASMAWI', 'FAIZ EKHWAN BIN JASMAWI (STAFF)'],
])('handles explicit spelling variants %s without fuzzy matching', (printed, stored) => {
  expect(matchCustomerInvoicePages({pages:[page(1, 'rental', printed)]}, 1, '2026-12', [account(stored,'rental')]).groups[0].reasons).toEqual([]);
});
it('keeps unmatched tenants and omitted pages visible without assigning another tenant', () => {
  const result = matchCustomerInvoicePages({pages:[page(1, 'rental', 'MITSUYA OTHER SDN BHD')]},2,'2026-12',[account('MITSUYA SDN BHD','rental')]);
  expect(result.groups).toEqual([]); expect(result.issues).toHaveLength(2);
});
it.each([
  {amount:799.99}, {amount:null}, {period:'2026-11'}, {confidence:'medium' as const}, {invoiceNo:''},
])('blocks uncertain or inconsistent invoice evidence %j', patch => {
  const result = matchCustomerInvoicePages({pages:[{...page(1),...patch}]},1,'2026-12',[account('MITSUYA SDN BHD','rental')]);
  expect(result.groups[0].reasons.length).toBeGreaterThan(0);
});
it('blocks a missing companion invoice, missing email, packaged account or ambiguous approval', () => {
  const rental=account('MITSUYA SDN BHD','rental');
  expect(matchCustomerInvoicePages({pages:[page(1)]},1,'2026-12',[rental,account(rental.name,'utility')]).groups[0].reasons.join()).toContain('missing');
  expect(matchCustomerInvoicePages({pages:[page(1)]},1,'2026-12',[{...rental,email:''}]).groups[0].reasons.join()).toContain('email');
  expect(matchCustomerInvoicePages({pages:[page(1)]},1,'2026-12',[{...rental,packaged:true}]).groups[0].reasons.join()).toContain('saved package');
  expect(matchCustomerInvoicePages({pages:[page(1)]},1,'2026-12',[rental,{...rental,id:'another'}]).groups).toEqual([]);
});
it('blocks both tenants with duplicate official numbers, not only the second tenant', () => {
  const result=matchCustomerInvoicePages({pages:[page(1),{...page(2,'rental','OTHER SDN BHD'),invoiceNo:page(1).invoiceNo}]},2,'2026-12',[account('MITSUYA SDN BHD','rental'),account('OTHER SDN BHD','rental',1)]);
  expect(result.groups.every(group=>group.reasons.length>0)).toBe(true);
});
it('rejects duplicated or out-of-bounds page numbers before drafts can be created', () => {
  expect(()=>matchCustomerInvoicePages({pages:[page(1),page(1)]},2,'2026-12',[])).toThrow('page numbers');
  expect(()=>matchCustomerInvoicePages({pages:[page(3)]},2,'2026-12',[])).toThrow('page numbers');
});

it('preserves non-Latin identities and rejects punctuation-only names instead of matching empty identities', () => {
  const approved=account('租户甲','rental');
  expect(matchCustomerInvoicePages({pages:[page(1,'rental','租户乙')]},1,'2026-12',[approved]).groups).toEqual([]);
  expect(matchCustomerInvoicePages({pages:[page(1,'rental','租户甲')]},1,'2026-12',[approved]).groups[0].company).toBe('租户甲');
  expect(matchCustomerInvoicePages({pages:[page(1,'rental','!!!')]},1,'2026-12',[account('???','rental')]).groups).toEqual([]);
});
