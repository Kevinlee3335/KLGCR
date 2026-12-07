import {NextRequest,NextResponse} from 'next/server';
import {z} from 'zod';
import {requirePaymentMailAdmin,PaymentMailError} from '@/lib/payment-mail/queries';
import {rereadPaymentProof} from '@/lib/payment-mail/reread';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const preferredRegion='sin1';
export const maxDuration=60;
const inputSchema=z.object({id:z.string().uuid(),proofId:z.string().uuid(),requestId:z.string().uuid()}).strict();
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(req:NextRequest){
 try{
  const actor=await requirePaymentMailAdmin();
  if(req.headers.get('origin')!==req.nextUrl.origin)return json({error:'Invalid origin'},403);
  if(!req.headers.get('content-type')?.toLowerCase().startsWith('application/json'))return json({error:'Send reading requests as JSON'},415);
  const text=await req.text();if(Buffer.byteLength(text)>2000)return json({error:'Reading request is too large'},413);
  return json(await rereadPaymentProof(actor.id,inputSchema.parse(JSON.parse(text))));
 }catch(cause){
  if(cause instanceof PaymentMailError)return json({error:cause.message},cause.status);
  if(cause instanceof z.ZodError||cause instanceof SyntaxError)return json({error:'Select the saved payment proof before reading again'},400);
  return json({error:'Unable to re-read the saved proof; existing payment data was preserved'},503);
 }
}
