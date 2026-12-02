// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({session:vi.fn(),single:vi.fn(),eq:vi.fn(),from:vi.fn()}));
vi.mock('./supabase/server',()=>({createClient:mocks.session}));
import {supplierQuotationReviewSignature} from './supplier-quotation-review-signature';
const signature={strokes:[[[.1,.2],[.8,.7]]]};
beforeEach(()=>{
  vi.resetAllMocks();const query={select:vi.fn(),eq:mocks.eq,maybeSingle:mocks.single};
  query.select.mockReturnValue(query);mocks.eq.mockReturnValue(query);mocks.from.mockReturnValue(query);
  mocks.session.mockResolvedValue({from:mocks.from});mocks.single.mockResolvedValue({data:{signature},error:null});
});
it('reads only the acting reviewer saved ink through their session',async()=>{
  expect(await supplierQuotationReviewSignature('actor')).toEqual(signature);
  expect(mocks.from).toHaveBeenCalledExactlyOnceWith('user_e_signatures');expect(mocks.eq).toHaveBeenCalledExactlyOnceWith('user_id','actor');
});
it.each([null,{strokes:[]},{strokes:[[[2,0],[0,0]]]},{strokes:[[[0,0],[0,0]]]}])('requires a valid saved personal signature (%j)',async value=>{
  mocks.single.mockResolvedValue({data:{signature:value},error:null});
  await expect(supplierQuotationReviewSignature('actor')).rejects.toThrow('personal E-signature');
});
it('does not leak a private signature storage error',async()=>{
  mocks.single.mockResolvedValue({data:null,error:{message:'private details'}});
  await expect(supplierQuotationReviewSignature('actor')).rejects.toThrow('personal E-signature');
});
