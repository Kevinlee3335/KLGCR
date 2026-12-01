import type {CommitteeReport} from './committee-report';

const muhammad={name:'Muhammad Muhammad',passport:'A13124209',bank:'RHB Bank',account:'25108500025654'};
function salimPayee(){
 const passport=process.env.KLGCR_COMMITTEE_SALIM_PASSPORT?.trim();
 const account=process.env.KLGCR_COMMITTEE_SALIM_ACCOUNT?.trim();
 if(!passport||!account)throw Error('Salim committee payment passport and bank account must be configured.');
 return {name:'Salim Nura',passport,bank:'RHB Bank',account};
}

/** Collection month, rather than the generation/payment date, determines the recipient. */
export function committeePayments(report:Pick<CommitteeReport,'month'|'remuneration'>){
 if(!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(report.month))throw Error('Invalid committee collection month');
 const totalCents=Math.round(Number(report.remuneration)*100);
 if(!Number.isSafeInteger(totalCents)||totalCents<0)throw Error('Invalid committee payable');
 const total=totalCents/100;
 if(report.month==='2026-11-01'){
  const salim=salimPayee();
  // The confirmed handover uses 30.5 days, including November's half day.
  // Round the first payment once and allocate the remainder so the total balances.
  const muhammadCents=Math.round(totalCents*40/61);
  return {total,basisDays:30.5,dailyRate:total/30.5,payees:[
   {...muhammad,amount:muhammadCents/100,days:20},
   {...salim,amount:(totalCents-muhammadCents)/100,days:10.5}
  ]};
 }
 return {total,basisDays:null,dailyRate:null,payees:[{
  ...(report.month>='2026-12-01'?salimPayee():muhammad),amount:total,days:null
 }]};
}
