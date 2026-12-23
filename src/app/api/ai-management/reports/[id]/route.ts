import {NextResponse} from 'next/server';
import {PDFDocument} from 'pdf-lib';
import {z} from 'zod';
import {getSessionProfile} from '@/lib/auth';
import {createAdminClient} from '@/lib/supabase/admin';
import {canReadManagementPrivate} from '@/lib/ai-management-roles';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const metadata=z.object({kind:z.enum(['daily','weekly','monthly']),period_start:z.string().regex(/^\d{4}-\d{2}-\d{2}$/)});
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 const profile=await getSessionProfile();
 if(!profile)return new NextResponse(null,{status:401});
 if(profile.role!=='admin')return new NextResponse(null,{status:403});
 const privateReport=new URL(request.url).searchParams.get('private')==='1';
 if(privateReport&&!canReadManagementPrivate(profile))return new NextResponse(null,{status:403});
 const id=z.string().uuid().safeParse((await params).id);
 if(!id.success)return new NextResponse(null,{status:404});
 try{
  const column=privateReport?'private_pdf_base64':'pdf_base64';
  const result=await createAdminClient().from('ai_management_period_reports').select('kind,period_start,'+column).eq('id',id.data).maybeSingle();
  if(result.error)return new NextResponse(null,{status:503});
  if(!result.data)return new NextResponse(null,{status:404});
  const row=result.data as unknown as Record<string,unknown>,meta=metadata.parse(row);
  const bytes=Buffer.from(z.string().max(2000000).parse(row[column]),'base64');
  if(bytes.subarray(0,5).toString()!=='%PDF-'||(await PDFDocument.load(bytes)).getPageCount()<1)throw Error('Invalid archive');
  return new NextResponse(new Uint8Array(bytes),{headers:{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="KLGCR-AI-'+meta.kind+'-'+meta.period_start+(privateReport?'-private':'')+'.pdf"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
 }catch{return new NextResponse(null,{status:503});}
}
