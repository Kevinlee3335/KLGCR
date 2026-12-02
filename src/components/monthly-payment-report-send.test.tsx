import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MonthlyPaymentReportSend } from './monthly-payment-report-send';
const id='00000000-0000-4000-8000-000000000001';
const fetcher=vi.fn();
const props={reportId:id,month:'2026-11',rowCount:30,originalSentAt:'2026-12-01T02:00:00Z'};
beforeEach(()=>{
 vi.resetAllMocks();vi.stubGlobal('fetch',fetcher);
 fetcher.mockResolvedValue(Response.json({id:null,status:'not_sent',sent_at:null}));
 HTMLDialogElement.prototype.showModal=vi.fn(function(this:HTMLDialogElement){this.setAttribute('open','');});
 HTMLDialogElement.prototype.close=vi.fn(function(this:HTMLDialogElement){this.removeAttribute('open');});
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('only reads status when mounted; viewing or opening confirmation never sends mail',async()=>{
 render(<MonthlyPaymentReportSend {...props}/>);
 const open=await screen.findByRole('button',{name:'Send both PDFs to Joey'});
 expect(fetcher).toHaveBeenCalledTimes(1);expect(fetcher.mock.calls[0][1]).not.toHaveProperty('method','POST');
 expect(screen.getByText(/James-approved saved report · 30 entries/)).toHaveTextContent('James-approved saved report');
 fireEvent.click(open);
 const dialog=screen.getByRole('alertdialog');expect(dialog).toHaveAttribute('open');
 expect(within(dialog).getByText('Joey · account1@keanlenggroup.com')).toBeInTheDocument();
 expect(within(dialog).getByText('Monthly Payment List PDF')).toBeInTheDocument();
 expect(within(dialog).getByText(/Original receipts and student-uploaded/)).toBeInTheDocument();
 expect(fetcher).toHaveBeenCalledTimes(1);
 fireEvent.click(within(dialog).getByRole('button',{name:'Cancel'}));expect(dialog).not.toHaveAttribute('open');expect(fetcher).toHaveBeenCalledTimes(1);
});
it('queues both PDFs only after the explicit confirm click and prevents duplicate confirmation',async()=>{
 const pending=Promise.withResolvers<Response>();
 fetcher.mockResolvedValueOnce(Response.json({id:null,status:'not_sent',sent_at:null})).mockReturnValueOnce(pending.promise);
 render(<MonthlyPaymentReportSend {...props}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Send both PDFs to Joey'}));
 const confirm=screen.getByRole('button',{name:'Send Payment List + receipts & payment proofs to Joey'});
 fireEvent.click(confirm);fireEvent.click(confirm);
 expect(fetcher).toHaveBeenCalledTimes(2);expect(confirm).toBeDisabled();
 expect(fetcher.mock.calls[1]).toEqual([`/api/membership/payment-report/${id}/send`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirm:true})}]);
 pending.resolve(Response.json({id:'delivery',status:'pending',sent_at:null},{status:202}));
 await screen.findByText('Queued after your confirmation');
 expect(screen.queryByRole('button',{name:'Send both PDFs to Joey'})).not.toBeInTheDocument();
});
it('shows original and supporting mail delivery separately and does not offer a duplicate send after success',async()=>{
 fetcher.mockResolvedValue(Response.json({id:'delivery',status:'sent',sent_at:'2026-12-02T03:00:00Z'}));
 render(<MonthlyPaymentReportSend {...props}/>);
 await screen.findByText('Sent');expect(screen.getByText(/Original Payment List email/)).toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Send both PDFs to Joey'})).not.toBeInTheDocument();
 expect(screen.getByRole('link',{name:'Preview saved supporting PDF'})).toHaveAttribute('href',`/admin/document-review/gym/${id}/supporting-documents`);
});
it('keeps the dialog open and offers status checking if an explicit submission fails',async()=>{
 fetcher.mockResolvedValueOnce(Response.json({id:null,status:'not_sent',sent_at:null})).mockResolvedValueOnce(Response.json({error:'rejected'},{status:503}));
 render(<MonthlyPaymentReportSend {...props}/>);fireEvent.click(await screen.findByRole('button',{name:'Send both PDFs to Joey'}));
 fireEvent.click(screen.getByRole('button',{name:'Send Payment List + receipts & payment proofs to Joey'}));
 await waitFor(()=>expect(screen.getAllByRole('alert').length).toBeGreaterThan(0));expect(screen.getByRole('alertdialog')).toHaveAttribute('open');
 expect(screen.getByRole('button',{name:'Check supporting-document email'})).toBeEnabled();
});
