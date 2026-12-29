import { expect, it } from 'vitest';
import { canReviewDocumentStage, documentReviewers, documentReviewStatus, documentVerificationSlots, pendingDocumentReviewers } from './document-review-status';
const [fikri,kevin,james]=documentReviewers;
it.each([fikri,kevin])('advances $name to James without the other verifier', reviewer=>{
 const entries=[{user_id:reviewer.id}];
 expect(pendingDocumentReviewers(entries)).toEqual([james]);
 expect(documentReviewStatus(1,false,[reviewer.id])).toBe('Pending James Approval');
 expect(documentReviewStatus(1,false)).toBe('Pending James Approval');
});
it('keeps historical signatures and starts with either verifier, but not James',()=>{
 expect(pendingDocumentReviewers([])).toEqual([fikri,kevin]);
 expect(documentVerificationSlots([{user_id:kevin.id},{user_id:fikri.id}])).toEqual([{user_id:fikri.id},{user_id:kevin.id}]);
 expect(pendingDocumentReviewers([{user_id:'unknown'}])).toEqual([fikri,kevin]);
 expect(canReviewDocumentStage('verification','james')).toBe(false);
 expect(canReviewDocumentStage('verified','james')).toBe(false);
});
