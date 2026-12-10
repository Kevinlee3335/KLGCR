import React from 'react';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {render,screen,waitFor,fireEvent,cleanup} from '@testing-library/react';
const h=vi.hoisted(()=>({on:vi.fn(),remove:vi.fn()}));
vi.mock('@/lib/supabase/client',()=>({createClient:()=>{const channel={on:h.on,subscribe:vi.fn()};h.on.mockReturnValue(channel);return {channel:()=>channel,removeChannel:h.remove};}}));
import {DailyBriefing} from './daily-briefing';
import {briefingDate} from '@/lib/daily-briefing';
const sample={owner:'owner',name:'Ariffin',date:'2026-12-08',updatedAt:'2026-12-08T02:00:00Z',due:true,sections:[{title:'Check-out Rooms',items:[{label:'Rooms awaiting cleaning completion',count:5,href:'/staff/checkouts'}]}]};
function reply(body:unknown,ok=true){return Promise.resolve({ok,json:async()=>body});}
beforeEach(()=>{sessionStorage.clear();Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};});
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();});
it('automatically shows current counts once; closing and background refresh do not reopen it',async()=>{
 let n=5;const fetch=vi.fn((url:string,options?:RequestInit)=>options?.method==='POST'?reply({claimed:true}):url.includes('check=1')?reply({owner:'owner',due:true}):reply({...sample,sections:[{title:'Check-out Rooms',items:[{...sample.sections[0].items[0],count:n}]}]}));vi.stubGlobal('fetch',fetch);
 render(<DailyBriefing userId="owner"/>);await waitFor(()=>expect(screen.getByRole('dialog')).toHaveAttribute('open'));expect(screen.getByText('5')).toBeInTheDocument();
 n=3;fireEvent.click(screen.getByRole('button',{name:'Refresh'}));await waitFor(()=>expect(screen.getByText('3')).toBeInTheDocument());
 fireEvent.click(screen.getByRole('button',{name:/^Close$/}));expect(screen.queryByRole('dialog')).not.toBeInTheDocument();fireEvent.focus(window);expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
it('does not auto-open on a second device that loses the atomic claim',async()=>{
 vi.stubGlobal('fetch',vi.fn((url:string,o?:RequestInit)=>o?.method==='POST'?reply({claimed:false}):url.includes('check=1')?reply({owner:'owner',due:true}):reply(sample)));
 render(<DailyBriefing userId="owner"/>);await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(3));expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
it('leaves failed sections retryable without marking the day as shown',async()=>{
 const fetch=vi.fn((url:string,_options?:RequestInit)=>url.includes('check=1')?reply({owner:'owner',due:true}):reply({...sample,sections:[{title:'Check-out Rooms',items:[],error:'Unable to refresh this section.'}]}));vi.stubGlobal('fetch',fetch);
 render(<DailyBriefing userId="owner"/>);await screen.findByRole('alert');expect(fetch.mock.calls.every(([,o])=>!(o as RequestInit|undefined)?.method)).toBe(true);expect(screen.queryByText('You’re all caught up.')).not.toBeInTheDocument();
});
it('skips loading counts when the account already opened the daily briefing',async()=>{
 const fetch=vi.fn(()=>reply({owner:'owner',due:false}));vi.stubGlobal('fetch',fetch);render(<DailyBriefing userId="owner"/>);await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(1));expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Open Daily Briefing'}));await waitFor(()=>expect(fetch.mock.calls.length).toBeGreaterThan(1));
});
it('rejects another owner’s stale response',async()=>{
 vi.stubGlobal('fetch',vi.fn((url:string)=>url.includes('check=1')?reply({owner:'owner',due:true}):reply({...sample,owner:'other'})));render(<DailyBriefing userId="owner"/>);await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(2));expect(screen.queryByText('Hello, Ariffin')).not.toBeInTheDocument();
});

it('does not auto-open when another device claims the day between eligibility and source loading',async()=>{
 const fetch=vi.fn((url:string)=>url.includes('check=1')?reply({owner:'owner',due:true}):reply({...sample,due:false}));vi.stubGlobal('fetch',fetch);
 render(<DailyBriefing userId="owner"/>);await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(2));expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('queues an immediate manual open behind the initial daily eligibility check',async()=>{
 let resolveCheck!:(value:unknown)=>void;const check=new Promise(resolve=>{resolveCheck=resolve;});
 const fetch=vi.fn((url:string)=>url.includes('check=1')?check:reply({...sample,due:false}));vi.stubGlobal('fetch',fetch);
 render(<DailyBriefing userId="owner"/>);fireEvent.click(screen.getByRole('button',{name:'Open Daily Briefing'}));
 expect(fetch).toHaveBeenCalledTimes(1);resolveCheck({ok:true,json:async()=>({owner:'owner',due:false})});
 await screen.findByText('Rooms awaiting cleaning completion');expect(fetch).toHaveBeenCalledTimes(2);expect(screen.getByRole('dialog')).toHaveAttribute('open');
});

it.each([true,false])('skips repeat eligibility checks after a confirmed claim (%s) but manual open reads fresh counts',async claimed=>{
 const date=briefingDate();
 const fetch=vi.fn((url:string,options?:RequestInit)=>{
  if(options?.method==='POST')return reply({claimed});
  return url.includes('check=1')?reply({owner:'owner',date,due:true}):reply({...sample,date});
 });
 vi.stubGlobal('fetch',fetch);
 const first=render(<DailyBriefing userId="owner"/>);
 await waitFor(()=>expect(sessionStorage.length).toBe(1));
 first.unmount();
 fetch.mockClear();
 render(<DailyBriefing userId="owner"/>);
 fireEvent.focus(window);
 expect(fetch).not.toHaveBeenCalled();
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 fetch.mockImplementation(()=>reply({...sample,date,due:false,name:'Current name'}));
 fireEvent.click(screen.getByRole('button',{name:'Open Daily Briefing'}));
 await screen.findByText('Hello, Current name');
 expect(fetch.mock.calls.map(([url])=>url)).toEqual(['/api/daily-briefing']);
});

it('keeps server-confirmed eligibility separate per account and rechecks at Malaysia midnight',async()=>{
 vi.useFakeTimers({toFake:['Date']});
 vi.setSystemTime(new Date('2026-12-10T15:59:59Z'));
 let owner='owner';
 const fetch=vi.fn(()=>reply({owner,date:briefingDate(),due:false}));
 vi.stubGlobal('fetch',fetch);
 const first=render(<DailyBriefing userId={owner}/>);
 await waitFor(()=>expect(sessionStorage.length).toBe(1));
 owner='other';first.rerender(<DailyBriefing userId={owner}/>);
 await waitFor(()=>expect(sessionStorage.length).toBe(2));
 owner='owner';first.rerender(<DailyBriefing userId={owner}/>);
 expect(fetch).toHaveBeenCalledTimes(2);
 vi.setSystemTime(new Date('2026-12-10T16:00:01Z'));
 fireEvent.focus(window);
 await waitFor(()=>expect(Object.values(sessionStorage)).toContain('2026-12-11'));
 expect(fetch).toHaveBeenCalledTimes(3);
});

it('does not retain a failed claim across pages; the next visit retries and displays the briefing',async()=>{
 const date=briefingDate();
 let available=false;
 const fetch=vi.fn((url:string,o?:RequestInit)=>o?.method==='POST'
  ?reply({claimed:available},available)
  :url.includes('check=1')?reply({owner:'owner',date,due:true}):reply({...sample,date}));
 vi.stubGlobal('fetch',fetch);
 const first=render(<DailyBriefing userId="owner"/>);
 await screen.findByLabelText('Refresh needed');
 expect(sessionStorage.length).toBe(0);
 first.unmount();available=true;
 render(<DailyBriefing userId="owner"/>);
 await screen.findByRole('dialog');
 expect(fetch).toHaveBeenCalledTimes(6);
});

it('falls back to the server when tab storage is disabled',async()=>{
 vi.spyOn(Storage.prototype,'getItem').mockImplementation(()=>{throw new Error('Storage disabled');});
 vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('Storage disabled');});
 const fetch=vi.fn(()=>reply({owner:'owner',date:briefingDate(),due:false}));
 vi.stubGlobal('fetch',fetch);
 const first=render(<DailyBriefing userId="owner"/>);
 await waitFor(()=>expect(screen.getByRole('button',{name:'Open Daily Briefing'}).parentElement).not.toHaveTextContent('Refreshing current records'));
 fireEvent.focus(window);expect(fetch).toHaveBeenCalledTimes(1);
 first.unmount();
 render(<DailyBriefing userId="owner"/>);
 expect(fetch).toHaveBeenCalledTimes(2);
});
