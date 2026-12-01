import {fireEvent,render,screen,waitFor,cleanup} from '@testing-library/react';
import {afterEach,beforeAll,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({review:vi.fn(),retry:vi.fn(),refresh:vi.fn()}));
vi.mock('@/app/(dashboard)/documents/suppliers/actions',()=>({reviewSupplierQuotation:mocks.review,retrySupplierQuotationMail:mocks.retry}));
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:mocks.refresh})}));
import {SupplierQuotationAction} from './supplier-quotation-action';
beforeAll(()=>{
 HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
 HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};
});
afterEach(()=>{cleanup();vi.clearAllMocks();});
it('does not verify on receipt or first click; confirms the exact PDF and source email before submitting',async()=>{
 render(<SupplierQuotationAction documentId="pdf" sourceMessageId="original-email" action="verify"/>);
 expect(mocks.review).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Verify'}));
 expect(screen.getByRole('dialog').textContent).toContain('agree with this quotation and its price');
 expect(mocks.review).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
 expect(mocks.review).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Verify'}));
 fireEvent.click(screen.getByRole('button',{name:'Confirm Verify'}));
 await waitFor(()=>expect(mocks.review).toHaveBeenCalledWith('pdf','original-email','verify'));
 expect(mocks.refresh).toHaveBeenCalledOnce();
});
it('makes the automatic supplier email consequence explicit before James approves and surfaces failures',async()=>{
 mocks.review.mockRejectedValueOnce(Error('Review changed. Refresh.'));
 render(<SupplierQuotationAction documentId="revision" sourceMessageId="new-email" action="approve"/>);
 fireEvent.click(screen.getByRole('button',{name:'Approve'}));
 expect(screen.getByRole('dialog').textContent).toContain('emailed automatically to the supplier who sent it');
 fireEvent.click(screen.getByRole('button',{name:'Confirm Approve'}));
 await waitFor(()=>expect(screen.getByRole('alert').textContent).toBe('Review changed. Refresh.'));
 expect(mocks.refresh).not.toHaveBeenCalled();
});
