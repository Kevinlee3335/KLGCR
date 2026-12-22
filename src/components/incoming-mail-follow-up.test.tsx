import {cleanup,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
const state=vi.hoisted(()=>({items:[] as {id:string;type:string;read_at:string|null;title:string;body:string;href:string;created_at:string;entity_id?:string}[]}));
vi.mock('./notification-session',()=>({useDashboardNotifications:()=>({snapshot:state})}));
import {IncomingMailFollowUp} from './incoming-mail-follow-up';
afterEach(()=>{cleanup();state.items=[];});
it('shows unread incoming emails with protected source links, but keeps unrelated notices out of the email feed',()=>{
 const mail={id:'a',type:'incoming_email',read_at:null,title:'New supplier email',body:'Open Documents to review.',href:'/documents/suppliers/sigma/emails/source',created_at:'2026-12-07T08:00:00Z'};
 state.items=[mail,{...mail,id:'b',read_at:'2026-12-07T08:01:00Z',title:'Read email'},{...mail,id:'c',type:'job_assigned',title:'Unrelated task'}];
 render(<IncomingMailFollowUp userId="admin"/>);
 expect(screen.getByRole('region',{name:'New incoming emails'})).toBeInTheDocument();
 expect(screen.getByRole('link',{name:'Open'})).toHaveAttribute('href',mail.href);
 expect(screen.queryByText('Read email')).not.toBeInTheDocument();expect(screen.queryByText('Unrelated task')).not.toBeInTheDocument();
});
it('opens an individual Unifi receipt instead of acknowledging every receipt sharing the archive link',()=>{
 const id='11111111-1111-4111-8111-111111111111';
 const mail={id:'receipt-notice',entity_id:id,type:'incoming_email',read_at:null,title:'New TM Unifi receipt email',body:'Open receipt.',href:'/documents/unifi-receipts',created_at:'2026-12-07T08:00:00Z'};
 state.items=[mail];
 const view=render(<IncomingMailFollowUp userId="admin"/>);
 expect(screen.getByRole('link',{name:'Open'})).toHaveAttribute('href',mail.href+'?receipt='+id);
 state.items=[{...mail,read_at:'2026-12-07T08:01:00Z'}];
 view.rerender(<IncomingMailFollowUp userId="admin"/>);
 expect(screen.queryByRole('region',{name:'New incoming emails'})).not.toBeInTheDocument();
});
