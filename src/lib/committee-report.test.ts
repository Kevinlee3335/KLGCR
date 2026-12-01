import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {committeePayable,renderCommitteeReport,type CommitteeReport} from "./committee-report";
beforeEach(()=>{
 vi.stubEnv('KLGCR_COMMITTEE_SALIM_PASSPORT','B00000000');
 vi.stubEnv('KLGCR_COMMITTEE_SALIM_ACCOUNT','00000000000000');
});
afterEach(()=>vi.unstubAllEnvs());
it('applies the exact contract thresholds and cap',()=>{
 for(const [total,payout] of [[0,500],[999.99,500],[1000,400],[2400,960],[7500,3000],[9000,3000]]) expect(committeePayable(total)).toBe(payout);
});
it('preserves template text and totals, escapes names, and paginates without losing rows',()=>{
 for(const n of [0,1,24,25,30,36,37,60,100]){
 const report:CommitteeReport={month:'2026-09-01',generated_at:'2026-10-07',template_version:1,entries:Array.from({length:n},(_,i)=>({member_id:String(i),full_name:`Name ${i} <script>`,amount:40,payments:[]})),payment_count:n,member_count:n,total_amount:n*40,remuneration:committeePayable(n*40),calculation_rule:''};
 const html=renderCommitteeReport(report);
 expect(html).toContain('SEPTEMBER 2026');
 expect(html.match(/LESS THAN RM 1000.00/g)||[]).toHaveLength(1);
 const pages=html.split('<section class="sheet">').slice(1);
 for(const page of pages.slice(1)){expect(page).not.toContain('AMOUNT PAYABLE');expect(page).not.toContain('TERMS &amp; CONDITIONS');expect(page).not.toMatch(/>A\)<|>B\)</);expect(page).toContain('NAME');}
 expect(html).toContain('TOTAL MEMBERSHIP RECEIVED (RM)');
 expect(html).toContain('Print / Save PDF');
 expect(html).not.toContain('<script>');
 expect(html.match(/Name \d+ &lt;script&gt;/g)||[]).toHaveLength(n);
 expect(html.match(/class="committee-entry"/g)||[]).toHaveLength(n);
 expect(html).toContain('<thead>');
 expect(html).not.toContain('break-after:page');
 expect(html).toContain(report.total_amount.toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2}));
 }
});
it('uses the collection month for both recipient details and November disbursements',()=>{
 const base:CommitteeReport={month:'2026-11-01',generated_at:'2027-01-07',template_version:1,entries:[],payment_count:30,member_count:30,total_amount:1200,remuneration:480,calculation_rule:''};
 const november=renderCommitteeReport(base);
 for(const text of ['Muhammad Muhammad','314.75','25108500025654','Salim Nura','165.25','00000000000000','B00000000','30.5','15.7377'])expect(november).toContain(text);
 const december=renderCommitteeReport({...base,month:'2026-12-01'});
 expect(december).toContain('Salim Nura');
 expect(december).not.toContain('Muhammad Muhammad');
 expect(december).not.toContain('25108500025654');
 const october=renderCommitteeReport({...base,month:'2026-10-01'});
 expect(october).toContain('Muhammad Muhammad');
 expect(october).not.toContain('Salim Nura');
});
