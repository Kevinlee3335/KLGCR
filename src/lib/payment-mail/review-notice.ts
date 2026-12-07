/** Older rows contain cascading missing-field warnings after one service failure. */
export function paymentReadingIssue(reasons:string[]):string|null {
 const issue=reasons.find(reason=>/^Automatic reading (?:failed|was inconclusive|is not configured|budget|service|returned|could not)|^The inbox connection owner/i.test(reason));
 if(!issue)return null;
 return /^(Automatic reading failed|Automatic reading was inconclusive)/.test(issue)
  ?'The reading service did not return usable payment details. The original saved proof is available for manual review.'
  :issue;
}
export function paymentReviewReasons(reasons:string[]) {
 const systemIssue=paymentReadingIssue(reasons);
 const cascading=new Set(['Confirm the transferred amount','Confirm the payment date','Confirm the bank reference','Currency is not clearly MYR','Payment evidence is unclear','Bank transfer is not clearly successful; check the actual bank account']);
 return {systemIssue,reasons:systemIssue?reasons.filter(reason=>!cascading.has(reason)&&!paymentReadingIssue([reason])):reasons};
}
