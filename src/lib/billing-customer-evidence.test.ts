// @vitest-environment node
import {PDFDocument} from 'pdf-lib';
import sharp from 'sharp';
import {expect, it} from 'vitest';
import {assembleCustomerInvoicePdf, CustomerInvoiceError} from './billing-customer-invoices';
import type {BillingLine} from './billing-preview';
const meter = {label:'Electricity',unit:'kWh',prev:123,curr:125,usage:2,rate:0.6,amount:1.2,previousDate:'2026-11-01',currentDate:'2026-12-01'};
const line: BillingLine={name:'Example Tenant',billNo:'U-1',amount:1.2,addr:[],description:'December',details:[meter]};
it('blocks Utility draft assembly without BOTH original meter photos or dated readings', async()=>{
  const original=await PDFDocument.create(); original.addPage();
  await expect(assembleCustomerInvoicePdf(line.name,'2026-12',[{document:original,page:1}],{line})).rejects.toBeInstanceOf(CustomerInvoiceError);
  const image='data:image/png;base64,'+(await sharp({create:{width:20,height:20,channels:3,background:'red'}}).png().toBuffer()).toString('base64');
  const withPhoto={...line,details:[{...meter,photo:image}]};
  await expect(assembleCustomerInvoicePdf(line.name,'2026-12',[{document:original,page:1}],{line:withPhoto})).rejects.toThrow('previous meter photo');
  await expect(assembleCustomerInvoicePdf(line.name,'2026-12',[{document:original,page:1}],{line:{...line,details:[{...meter,photo:image,previousPhoto:image,currentDate:undefined}]}})).rejects.toThrow('current reading or date');
});
it('preserves invoice pages and embeds previous/current images and readings into the SAME PDF',async()=>{
  const original=await PDFDocument.create();original.addPage().drawText('Official Accounts Rental');original.addPage().drawText('Official Accounts Utilities');
  const makeImage=async(background:string)=>'data:image/png;base64,'+(await sharp({create:{width:20,height:20,channels:3,background}}).png().toBuffer()).toString('base64');
  const utility={...line,details:[{...meter,previousPhoto:await makeImage('red'),photo:await makeImage('blue')}]};
  const pdf=await assembleCustomerInvoicePdf(line.name,'2026-12',[{document:original,page:1},{document:original,page:2}],{line:utility});
  expect(pdf.getPageCount()).toBe(3);
  const {getDocument,OPS}=await import('pdfjs-dist/legacy/build/pdf.mjs');const task=getDocument({data:await pdf.save(),isEvalSupported:false,useSystemFonts:true});
  try {const saved=await task.promise;const page=await saved.getPage(3);const content=await page.getTextContent();const text=content.items.flatMap(item=>'str'in item?[item.str]:[]);
    expect(text).toEqual(expect.arrayContaining(['123','125','1-Nov-26','1-Dec-26']));
    const ops=await page.getOperatorList();expect(ops.fnArray.filter(op=>op===OPS.paintImageXObject)).toHaveLength(2);
  }finally{await task.destroy();}
});
