import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {CustomerInvoicePackages} from './customer-invoice-packages';
const api='/api/billing-preview/customer-invoices';
const accounts=[{id:'run',index:0,kind:'rental',name:'Tenant One',amount:800,billNo:'R1',email:'one@example.test',packaged:false},
  {id:'run',index:1,kind:'rental',name:'Tenant Two',amount:450,billNo:'R2',email:'two@example.test',packaged:false}];
let packs: Record<string,unknown>[], sends: string[], calls: string[], uncertain: boolean;
const reply=(value:unknown)=>new Response(JSON.stringify(value));
beforeEach(()=>{
  packs=[];sends=[];calls=[];uncertain=false;
  URL.createObjectURL=vi.fn(()=> 'blob:fixture');URL.revokeObjectURL=vi.fn();
  vi.stubGlobal('fetch',vi.fn(async(url:string, options?:RequestInit)=>{
    calls.push(url);
    if(!options?.method)return reply({accounts,packages:packs});
    if(url.endsWith('/analyse'))return reply({groups:accounts.map((account,index)=>({company:account.name,email:account.email,reasons:[],rental:{runId:account.id,lineIndex:account.index,page:index+1,invoiceNo:`HQ-${index}`},utility:null})),issues:[]});
    if(typeof options.body==='string'){
      const {id}=JSON.parse(options.body);sends.push(id);
      if(uncertain)return reply({status:'delivery_pending'});
      packs=packs.map(pack=>pack.id===id?{...pack,status:'sent'}:pack);return reply(packs.find(pack=>pack.id===id));
    }
    const input=JSON.parse(String((options.body as FormData).get('mapping')));
    const pack={id:`draft-${input.rental.lineIndex}`,period:input.period,company_name:accounts[input.rental.lineIndex].name,recipient:input.email,status:'draft',page_count:1,rental_run_id:'run',rental_line_index:input.rental.lineIndex};
    packs.push(pack);return reply(pack);
  }));
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
async function prepare(){
  render(<CustomerInvoicePackages initialPeriod="2026-12"/>);
  const input=await screen.findByLabelText('Accounts PDF');
  await waitFor(()=>expect(input).toBeEnabled());
  fireEvent.change(input,{target:{files:[new File(['%PDF-1.7'],'accounts.pdf',{type:'application/pdf'})]}});
  fireEvent.click(screen.getByRole('button',{name:'Read PDF and prepare tenant drafts'}));
  await screen.findByText('2 tenant PDF drafts prepared. Review the PDFs and recipients before sending. No emails have been sent.');
}
it('one upload prepares multiple tenant drafts and never sends before explicit confirmation',async()=>{
  await prepare();expect(packs).toHaveLength(2);expect(sends).toEqual([]);
  expect(screen.queryByLabelText('Rental invoice')).not.toBeInTheDocument();
  const send=screen.getByRole('button',{name:'Send prepared tenant emails'});expect(send).toBeDisabled();
  expect(screen.getByTitle('Invoice package for Tenant One')).toHaveAttribute('src',`${api}?pdf=draft-0`);
  fireEvent.click(screen.getByLabelText(/I reviewed all prepared PDFs/));fireEvent.click(send);
  await screen.findByText('2 tenant emails sent. Check each delivery in Package history.');
  expect(sends).toEqual(['draft-0','draft-1']);
});
it('stops the batch on uncertain delivery and does not send remaining tenants or blindly retry',async()=>{
  await prepare();uncertain=true;fireEvent.click(screen.getByLabelText(/I reviewed all prepared PDFs/));
  fireEvent.click(screen.getByRole('button',{name:'Send prepared tenant emails'}));
  await screen.findByText(/Remaining drafts were not sent/);expect(sends).toEqual(['draft-0']);
  expect(screen.getByRole('button',{name:'Send prepared tenant emails'})).toBeDisabled();
});
it('changing month clears the prior upload review and batch confirmation',async()=>{
  await prepare();fireEvent.click(screen.getByLabelText(/I reviewed all prepared PDFs/));
  fireEvent.change(screen.getByLabelText('Billing month'),{target:{value:'2027-01'}});
  await act(async()=>{});
  expect(screen.queryByRole('button',{name:'Send prepared tenant emails'})).not.toBeInTheDocument();
  expect(sends).toEqual([]);
});
