// @vitest-environment node
import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
it('checks incoming Unifi mail and retries phone alerts every five minutes without accelerating business mail',()=>{
 const jobs=JSON.parse(readFileSync('vercel.json','utf8')).crons as {path:string;schedule:string}[];
 expect(jobs.filter(j=>j.path==='/api/cron/unifi-invoices')).toEqual([{path:'/api/cron/unifi-invoices',schedule:'*/5 * * * *'}]);
 expect(jobs.find(j=>j.path==='/api/cron/incoming-mail-notifications')?.schedule).toBe('*/5 * * * *');
 expect(jobs.find(j=>j.path==='/api/cron/billing-payment-evidence')?.schedule).toBe('0 1 * * *');
 expect(jobs.find(j=>j.path==='/api/cron/supplier-quotations')?.schedule).toBe('*/15 * * * *');
});
