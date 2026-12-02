import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({getDocument:vi.fn(),worker:{workerSrc:''}}));
vi.mock('pdfjs-dist',()=>({getDocument:mocks.getDocument,GlobalWorkerOptions:mocks.worker}));
import {PaymentEvidencePreview} from './payment-evidence-preview';
const endpoint='/admin/members/payment-list/2026-12/supporting-documents';
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r;});return {promise,resolve};}
const response=()=>new Response('%PDF-test-data',{headers:{'Content-Type':'application/pdf'}});
let fetchMock:ReturnType<typeof vi.fn>,renderPage:ReturnType<typeof vi.fn>,getPage:ReturnType<typeof vi.fn>,destroy:ReturnType<typeof vi.fn>,cancel:ReturnType<typeof vi.fn>,createUrl:ReturnType<typeof vi.fn>,revokeUrl:ReturnType<typeof vi.fn>;
beforeEach(()=>{
 vi.clearAllMocks();fetchMock=vi.fn().mockResolvedValue(response());vi.stubGlobal('fetch',fetchMock);
 createUrl=vi.fn().mockReturnValue('blob:preview-1');revokeUrl=vi.fn();
 Object.defineProperty(URL,'createObjectURL',{configurable:true,value:createUrl});Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:revokeUrl});
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({} as CanvasRenderingContext2D);
 vi.stubGlobal('ResizeObserver',class {observe(){}disconnect(){}});
 cancel=vi.fn();renderPage=vi.fn().mockImplementation(()=>({promise:Promise.resolve(),cancel}));
 getPage=vi.fn().mockResolvedValue({getViewport:({scale}:{scale:number})=>({width:595*scale,height:842*scale}),render:renderPage,cleanup:vi.fn()});
 destroy=vi.fn().mockResolvedValue(undefined);
 mocks.getDocument.mockReturnValue({promise:Promise.resolve({numPages:24,getPage}),destroy});
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();});
it('shows preparing immediately while the same-origin monthly export is still generating',async()=>{
 const pending=deferred<Response>();fetchMock.mockReturnValue(pending.promise);
 render(<PaymentEvidencePreview sourceUrl={endpoint} fileName="December.pdf"/>);
 expect(screen.getByText('Opening receipts & payment proofs…')).toBeVisible();expect(screen.getByText(/Updated monthly documents/)).toBeVisible();expect(screen.queryByRole('link',{name:'Download PDF'})).toBeNull();
 expect(fetchMock).toHaveBeenCalledWith(new URL(endpoint,window.location.href).href,expect.objectContaining({cache:'no-store',credentials:'same-origin',signal:expect.any(AbortSignal)}));
 await act(async()=>pending.resolve(response()));
 expect(await screen.findByRole('img',{name:'PDF page 1 of 24'})).toBeVisible();expect(mocks.worker.workerSrc).toBe('/pdfjs/pdf.worker.min.mjs?v=5.4.296');
 expect(mocks.getDocument).toHaveBeenCalledWith(expect.objectContaining({isEvalSupported:false,useSystemFonts:true}));
});
it('renders only the requested page, with bounded previous/next controls',async()=>{
 render(<PaymentEvidencePreview sourceUrl={endpoint} fileName="December.pdf"/>);
 await screen.findByRole('img',{name:'PDF page 1 of 24'});await waitFor(()=>expect(renderPage).toHaveBeenCalledTimes(1));
 expect(getPage).toHaveBeenCalledTimes(1);expect(getPage).toHaveBeenCalledWith(1);expect(screen.getByRole('button',{name:'Previous page'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Next page'}));await screen.findByRole('img',{name:'PDF page 2 of 24'});await waitFor(()=>expect(getPage).toHaveBeenLastCalledWith(2));
 expect(getPage).toHaveBeenCalledTimes(2);expect(screen.getAllByRole('img')).toHaveLength(1);expect(fetchMock).toHaveBeenCalledTimes(1);
});
it('downloads the exact fetched blob without refetching or relying on a native PDF plug-in',async()=>{
 render(<PaymentEvidencePreview sourceUrl={endpoint} fileName="December.pdf"/>);
 const download=await screen.findByRole('link',{name:'Download PDF'});expect(download).toHaveAttribute('href','blob:preview-1');expect(download).toHaveAttribute('download','December.pdf');
 expect(createUrl).toHaveBeenCalledTimes(1);expect(createUrl.mock.calls[0][0]).toBeInstanceOf(Blob);expect(fetchMock).toHaveBeenCalledTimes(1);expect(document.querySelector('iframe,object,embed')).toBeNull();
});
it.each([new Response('Access denied',{status:403}),new Response('<html>sign in</html>',{headers:{'Content-Type':'text/html'}}),new Response('wrong bytes',{headers:{'Content-Type':'application/pdf'}})])('shows a sanitized retry when an export is denied or not a PDF',async bad=>{
 fetchMock.mockResolvedValueOnce(bad).mockResolvedValueOnce(response());render(<PaymentEvidencePreview sourceUrl={endpoint} fileName="December.pdf"/>);
 expect(await screen.findByRole('alert')).toHaveTextContent('Unable to prepare this PDF');expect(screen.queryByRole('link',{name:'Download PDF'})).toBeNull();expect(mocks.getDocument).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Retry PDF'}));expect(await screen.findByRole('link',{name:'Download PDF'})).toBeVisible();expect(fetchMock).toHaveBeenCalledTimes(2);
});
it('keeps Download PDF available if the local worker or renderer cannot open it',async()=>{
 mocks.getDocument.mockImplementationOnce(()=>({promise:Promise.reject(Error('secret worker path')),destroy}));
 render(<PaymentEvidencePreview sourceUrl={endpoint} fileName="December.pdf"/>);
 expect(await screen.findByRole('alert')).toHaveTextContent('PDF is ready to download');expect(screen.getByRole('alert')).not.toHaveTextContent('secret');expect(screen.getByRole('link',{name:'Download PDF'})).toBeVisible();
});
it('aborts the old request and clears old report pages/downloads when the source changes',async()=>{
 const pending=deferred<Response>();const view=render(<PaymentEvidencePreview sourceUrl={endpoint} fileName="December.pdf"/>);
 await screen.findByRole('img',{name:'PDF page 1 of 24'});const oldSignal=fetchMock.mock.calls[0][1].signal as AbortSignal;
 fetchMock.mockReturnValueOnce(pending.promise);view.rerender(<PaymentEvidencePreview sourceUrl="/api/billing-payment-evidence?kind=rental&month=2026-11" fileName="Rental.pdf"/>);
 expect(oldSignal.aborted).toBe(true);expect(revokeUrl).toHaveBeenCalledWith('blob:preview-1');expect(destroy).toHaveBeenCalled();expect(screen.queryByRole('img')).toBeNull();expect(screen.queryByRole('link',{name:'Download PDF'})).toBeNull();expect(screen.getByText('Opening receipts & payment proofs…')).toBeVisible();
 await act(async()=>pending.resolve(response()));expect(await screen.findByRole('link',{name:'Download PDF'})).toHaveAttribute('download','Rental.pdf');
});
it('aborts an unfinished export on unmount and never creates its blob afterwards',async()=>{
 const pending=deferred<Response>();fetchMock.mockReturnValueOnce(pending.promise);const view=render(<PaymentEvidencePreview sourceUrl={endpoint} fileName="December.pdf"/>);
 const signal=fetchMock.mock.calls[0][1].signal as AbortSignal;view.unmount();expect(signal.aborted).toBe(true);
 await act(async()=>pending.resolve(response()));expect(createUrl).not.toHaveBeenCalled();expect(mocks.getDocument).not.toHaveBeenCalled();
});
it('times out with a clear retry instead of leaving a permanent blank page',async()=>{
 vi.useFakeTimers();fetchMock.mockImplementationOnce((_url:string,options:{signal:AbortSignal})=>new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(Error('aborted')))));
 render(<PaymentEvidencePreview sourceUrl={endpoint} fileName="December.pdf"/>);
 await act(async()=>vi.advanceTimersByTimeAsync(240_000));expect(screen.getByRole('alert')).toHaveTextContent('took too long');expect(screen.getByRole('button',{name:'Retry PDF'})).toBeVisible();
});
it('rejects an outside source before transmitting any payment request',async()=>{
 render(<PaymentEvidencePreview sourceUrl="https://outside.example/payment.pdf" fileName="December.pdf"/>);expect(await screen.findByRole('alert')).toHaveTextContent('Unable to prepare');expect(fetchMock).not.toHaveBeenCalled();
});
