// @vitest-environment node
import {renderToStaticMarkup} from 'react-dom/server';
import {beforeEach,expect,it,vi} from 'vitest';
import UnifiReceiptsPage from './page';

const mocks=vi.hoisted(()=>({role:vi.fn(),receipts:vi.fn()}));
vi.mock('@/lib/auth',()=>({requireRole:mocks.role}));
vi.mock('@/lib/unifi-receipts',()=>({listUnifiReceipts:mocks.receipts,unifiReceiptsPath:'/documents/unifi-receipts'}));
vi.mock('@/lib/unifi-invoices',()=>({listUnifiInvoices:async()=>[]}));
vi.mock('@/lib/unifi-webmail-connection',()=>({getUnifiWebmailConnectionStatus:async()=>({checkedFolders:[]})}));
vi.mock('@/components/app-shell',()=>({AppShell:({children}:{children:React.ReactNode})=><main>{children}</main>}));
vi.mock('@/components/acknowledge-incoming-email',()=>({
  AcknowledgeIncomingEmail:({sourceKind,sourceId}:{sourceKind:string;sourceId:string})=>
    <button type="button" data-source-kind={sourceKind} data-source-id={sourceId}>Acknowledge</button>,
}));
vi.mock('./actions',()=>({linkUnifiPaymentReceipt:vi.fn()}));

const firstId='11111111-1111-4111-8111-111111111111';
const secondId='22222222-2222-4222-8222-222222222222';
function receipt(id:string,subject:string) {
  return {id,subject,sender:'test@example.invalid',received_at:'2026-12-20T00:00:00Z',source_folder:'Inbox',
    invoice_id:null,payment_date:null,amount:null,attachments:[],confirmed:true,body_text:subject+' original email'};
}
beforeEach(()=>{
  mocks.role.mockResolvedValue({id:'admin',role:'admin'});
  mocks.receipts.mockResolvedValue([receipt(firstId,'First receipt'),receipt(secondId,'Second receipt')]);
});

it('opens the exact receipt email and presents acknowledgement without suppressing the matching task',async()=>{
  const html=renderToStaticMarkup(await UnifiReceiptsPage({searchParams:Promise.resolve({receipt:secondId})}));
  expect(html).toContain('Second receipt original email');
  expect(html).not.toContain('First receipt original email');
  expect(html).toContain('<details open=""');
  expect(html).toContain('data-source-kind="unifi_receipt"');
  expect(html).toContain('data-source-id="'+secondId+'"');
  expect(html).toContain('Needs matching');
  expect(html).toContain('Link receipt');
  expect(html).toContain('Show all');
});

it('keeps email history available but excludes acknowledgement controls for read-only viewers',async()=>{
  mocks.role.mockResolvedValue({role:'management_viewer'});
  const html=renderToStaticMarkup(await UnifiReceiptsPage({searchParams:Promise.resolve({})}));
  expect(html).toContain('First receipt original email');
  expect(html).toContain('Second receipt original email');
  expect(html).not.toContain('>Acknowledge</button>');
  expect(html).not.toContain('Link receipt');
});
