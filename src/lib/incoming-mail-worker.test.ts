// @vitest-environment node
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {expect,it,vi} from 'vitest';
it('shows the same replacement tag and updates open windows even when realtime is disconnected',async()=>{
 const handlers=new Map<string,(event:unknown)=>void>();const show=vi.fn().mockResolvedValue(undefined);const post=vi.fn();
 runInNewContext(readFileSync('public/sw.js','utf8'),{self:{addEventListener:(event:string,callback:(event:unknown)=>void)=>handlers.set(event,callback),registration:{showNotification:show}},clients:{matchAll:async()=>[{postMessage:post}]},Date,Promise,URL});
 let work:Promise<unknown>|undefined;
 handlers.get('push')!({data:{json:()=>({title:'New payment email',body:'Review it',href:'/admin/payment-verification?id=example',tag:'incoming-mail-notice'})},waitUntil:(pending:Promise<unknown>)=>{work=pending;}});
 await work;
 expect(show).toHaveBeenCalledWith('New payment email',expect.objectContaining({tag:'incoming-mail-notice'}));
 expect(post).toHaveBeenCalledWith({type:'incoming-mail',href:'/admin/payment-verification?id=example'});
});
