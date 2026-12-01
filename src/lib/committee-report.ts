import template,{type TemplateRow} from "./committee-report-template";
import { escapeHtml } from "./membership";
import {committeePayments} from './committee-payments';
export type CommitteeEntry = {member_id:string;full_name:string;amount:number;payments:{id:string;kind:string;amount:number;approved_at:string;membership_month:string}[]};
export type CommitteeReport = {month:string;generated_at:string;template_version:number;entries:CommitteeEntry[];payment_count:number;member_count:number;total_amount:number;remuneration:number;calculation_rule:string};
export function committeeMonthLabel(month:string) {
 return new Date(month+"T00:00:00+08:00").toLocaleDateString("en-GB",{month:"long",year:"numeric",timeZone:"Asia/Kuala_Lumpur"}).toUpperCase();
}
export function committeePayable(total:number) { return total<1000 ? 500 : Math.min(Math.round(total*40)/100,3000); }
export function validCommitteeMonth(month:string) {return /^\d{4}-(0[1-9]|1[0-2])-01$/.test(month);}
const money=(n:number)=>Number(n).toLocaleString("en-MY",{minimumFractionDigits:2,maximumFractionDigits:2});
/** Preserve the workbook's original form while letting actual rows flow across A4 pages. */
export function renderCommitteeReport(report:CommitteeReport, printable=true) {
 const label=committeeMonthLabel(report.month);
 const scale=700/template.widths.reduce((a,b)=>a+b,0);
 function rows(data:TemplateRow[],overrides:Record<string,string>={}) {
  return data.map(row=>`<tr style="height:${row.height*4/3*scale}px">${row.cells.map(cell=>{
   const borders=Object.entries(cell.border).filter(([,v])=>v).map(([side])=>`border-${side}:1px solid #111`).join(';');
   const value=overrides[cell.ref]??String(cell.value);
   return `<td${cell.ref==='F15'?' class="member-name"':''} colspan="${cell.colspan}" rowspan="${cell.rowspan}" style="font-family:${cell.font || 'Tahoma'},Arial,sans-serif;font-size:${((cell.ref==="E10"||cell.ref==="E58")?10:(cell.size||12))*4/3*scale}px;font-weight:${cell.bold?700:400};text-decoration:${cell.underline?'underline':'none'};text-align:${cell.align==='center'?'center':cell.align==='right'?'right':'left'};vertical-align:${cell.vertical==='top'?'top':'middle'};padding-left:${(cell.indent||0)*10*scale}px;${borders}">${escapeHtml(value).replaceAll('\n','<br>')}</td>`;
  }).join('')}</tr>`).join('');
 }
 const payment=committeePayments(report);
 const columns=`<colgroup>${template.widths.map(w=>`<col style="width:${w/template.widths.reduce((a,b)=>a+b,0)*100}%">`).join('')}</colgroup>`;
 const headerIndex=template.first.findIndex(row=>row.cells.some(cell=>cell.ref==='C13'));
 const intro=rows(template.first.slice(0,headerIndex),{'C1':`SPORTS CLUB COMMITTEE FEES - ${label}`,'C4':`AMOUNT PAYABLE TO SPORTS COMMITTEE : RM ${money(report.remuneration)}`});
 const listHeader=rows(template.first.slice(headerIndex),{'L13':`${label}\n(MYR)`});
 const body=report.entries.map((entry,i)=>rows(template.body,{'C15':String(i+1),'F15':entry.full_name,'L15':money(entry.amount)}).replace(/<tr/g,'<tr class="committee-entry"')).join('');
 const payees=payment.payees.map(payee=>`<div class="payee"><p><strong>${escapeHtml(payee.name)}</strong><strong>RM ${money(payee.amount)}</strong></p><dl><dt>Passport</dt><dd>${escapeHtml(payee.passport)}</dd><dt>Bank</dt><dd>${escapeHtml(payee.bank)}</dd><dt>Account No.</dt><dd>${escapeHtml(payee.account)}</dd>${payee.days===null?'':`<dt>Allocation</dt><dd>${payee.days} days / ${payment.basisDays} days</dd>`}</dl></div>`).join('');
 const footer=rows(template.footer.slice(0,1),{'L87':money(report.total_amount)})+`<tr><td colspan="15"><section class="payments"><h2>PAYMENT TO BE MADE TO :</h2>${payment.basisDays===null?'':`<p class="basis">Prorated payment: RM ${money(payment.total)} ÷ ${payment.basisDays} days = RM ${payment.dailyRate!.toFixed(4)} per day</p>`}<div class="payees">${payees}</div><p class="payment-total">TOTAL PAYMENT: RM ${money(payment.total)}</p></section></td></tr>`;
 const pages=`<section class="sheet"><table>${columns}<tbody>${intro}</tbody></table><table class="member-list">${columns}<thead>${listHeader}</thead><tbody>${body}</tbody><tbody class="report-end">${footer}</tbody></table></section>`;
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sports Committee - ${label}</title><style>@page{size:A4 portrait;margin:8mm 6.35mm 12mm}*{box-sizing:border-box}body{margin:0;background:#eee;color:#111}.toolbar{padding:16px;display:flex;gap:12px;align-items:center;justify-content:center;font:14px Arial}.toolbar a,.toolbar button{padding:10px 18px;border:1px solid #c7a14b;border-radius:8px;background:#fff;color:#392d14;text-decoration:none;cursor:pointer}.sheet{width:197.3mm;min-height:270mm;padding:0;margin:16px auto;background:white}table{width:100%;border-collapse:collapse;table-layout:fixed}td{padding-top:0;padding-bottom:0;white-space:nowrap;overflow:visible;line-height:1.05}.committee-entry{height:19px!important;break-inside:avoid}.committee-entry td{font-size:12px!important;line-height:1.15}.committee-entry .member-name{white-space:normal;overflow-wrap:anywhere;padding:2px 6px!important}.member-list thead{display:table-header-group}.report-end{break-inside:avoid}.payments{font:12px/1.3 Tahoma,Arial,sans-serif;margin:12px 5.8% 0;white-space:normal}.payments h2{font-size:12px;margin:0 0 5px}.basis{margin:0 0 6px}.payees{display:flex;gap:20px}.payee{flex:1;min-width:0}.payee p{display:flex;justify-content:space-between;gap:8px;margin:0 0 5px}.payee dl{display:grid;grid-template-columns:76px 1fr;gap:2px 8px;margin:0}.payee dt,.payee dd{margin:0;overflow-wrap:anywhere}.payment-total{margin:8px 0 0;text-align:right;font-weight:bold}@media print{body{background:white}.toolbar{display:none}.sheet{margin:0;min-height:0;width:100%}}@media(max-width:780px){body{overflow-x:auto}.toolbar{justify-content:flex-start;min-width:740px}}</style></head><body>${printable?'<nav class="toolbar"><a href="/admin/members/committee-reports">← Saved reports</a><button onclick="window.print()">Print / Save PDF</button><span>Saved monthly report · A4 portrait</span></nav>':''}${pages}</body></html>`;
}
