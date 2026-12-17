// @vitest-environment node
import {expect,it} from 'vitest';
import {PDFDocument} from 'pdf-lib';
import sharp from 'sharp';
import {batchMaterialTotals,batchMovements,batchSummary,batchRoomDefectGroups,type BatchSnapshot} from './checkout-batches';
import {checkoutBatchPdf} from './checkout-batch-pdf';
import {writeFileSync,mkdirSync,readFileSync,existsSync} from 'node:fs';
const empty=():BatchSnapshot=>({version:1,batch:{id:'batch',batch_no:'COB-2026-0001',name:'QA',state:'closed',started_at:'2026-10-28T04:00:00Z',closed_at:'2026-11-23T08:00:00Z',closed_by_name:'Test Admin',summary_document_id:'s',details_document_id:'d'},rooms:[],defects:[],history:[],photos:[],painting:[],requests:[],request_items:[],decisions:[],issues:[],stockouts:[],returns:[]});
it('keeps cleaning-only findings in the archive without counting them as maintenance in the batch summary',()=>{
 const s=empty();
 const room={reference_no:'COR',room_no:'101',block:'B',status:'second_inspection',deleted_at:null,created_at:s.batch.started_at,ready_at:null,maintenance_name:null,cleaner_name:null,inspection_checklist:null};
 s.rooms=[{...room,id:'dirty'},{...room,id:'mixed'},{...room,id:'removed',deleted_at:s.batch.closed_at}];
 s.defects=[...['Fan dirty','Toilet dirty','Floor dirty','WC dirty','Sink dirty','Curtain dirty','Floor trap dirty','Table dirty','Door dirty','Wardrobe dirty','Bed dirty'].map((description,i)=>({id:'dirty-'+i,checkout_room_id:'dirty',description,status:'open'})),{id:'mixed-dirty',checkout_room_id:'mixed',description:'Fan dirty',status:'open'},{id:'real',checkout_room_id:'mixed',description:'Window dirty',status:'open'},{id:'removed',checkout_room_id:'removed',description:'Wall moldy',status:'open'}];
 const original=JSON.stringify(s);
 expect(batchSummary(s)).toEqual({total:2,ready:0,repairRooms:1,defects:1,cleaned:0,removed:1});
 expect(JSON.stringify(s)).toBe(original);
});
it('counts actual issues and direct stock-outs once, keeps units separate, and uses exact hundredths for returns',()=>{
 const s=empty();s.issues=[{id:1,inventory_item_id:'i',description:'Cleaner',unit:'L',inventory_group:'cleaner',qty:.3}];s.stockouts=[{id:2,inventory_item_id:'i',description:'Cleaner',unit:'L',inventory_group:'cleaner',qty:.1},{id:3,inventory_item_id:'i',description:'Cleaner',unit:'bottle',inventory_group:'cleaner',qty:1}];s.returns=[{id:'r',issue_id:1,qty:.1}];s.request_items=[{id:'not-issued',requested_qty:99,approved_qty:99}];
 expect(batchMovements(s).map(m=>m.net)).toEqual([.2,.1,1]);const totals=batchMaterialTotals(s);expect(totals.find(t=>t.unit==='L')).toMatchObject({quantity:.4,returned:.1,net:.3});expect(totals).toHaveLength(2);
});
it('uses saved responsibility for repair totals and keeps historical or unknown furniture work conservative',()=>{
 const s=empty();
 const room={reference_no:'COR',room_no:'101',block:'B',status:'rectification',deleted_at:null,created_at:s.batch.started_at,ready_at:null,maintenance_name:null,cleaner_name:null,inspection_checklist:null};
 s.rooms=[{...room,id:'external'},{...room,id:'local'},{...room,id:'legacy'},{...room,id:'removed',deleted_at:s.batch.closed_at}];
 s.defects=[
  {id:'utm',checkout_room_id:'external',description:'Wardrobe moldy',status:'open',work_scope:'utmspace_reference'},
  {id:'utm-rectified',checkout_room_id:'external',description:'Chair missing',status:'rectified',work_scope:'utmspace_reference'},
  {id:'dirty',checkout_room_id:'external',description:'Wardrobe dirty',status:'open',work_scope:'housekeeping'},
  {id:'klg',checkout_room_id:'local',description:'Chair missing',status:'open',work_scope:'maintenance'},
  {id:'unknown',checkout_room_id:'local',description:'Table moldy',status:'open',work_scope:'unrecognised'},
  {id:'legacy',checkout_room_id:'legacy',description:'Wardrobe moldy',status:'open',utmspace_pdf_source:{work_scope:'utmspace_reference'}},
  {id:'removed-utm',checkout_room_id:'removed',description:'Mattress moldy',status:'open',work_scope:'utmspace_reference'},
 ];
 const original=JSON.stringify(s);
 expect(batchSummary(s)).toEqual({total:3,ready:0,repairRooms:2,defects:3,cleaned:0,removed:1});
 expect(batchRoomDefectGroups(s,'external')).toEqual({operational:[s.defects[2]],utmspaceReference:s.defects.slice(0,2)});
 expect(batchRoomDefectGroups(s,'legacy')).toEqual({operational:[s.defects[5]],utmspaceReference:[]});
 expect(JSON.stringify(s)).toBe(original);
});
it('separates original UTM furniture findings in the details PDF and retains their evidence and source wording',async()=>{
 const s=empty();s.rooms=[{id:'r',reference_no:'COR-REFERENCE-QA',room_no:'101',block:'B',status:'rectification',deleted_at:null,created_at:s.batch.started_at,ready_at:null,maintenance_name:'Test Maintenance',cleaner_name:null,inspection_checklist:null,utmspace_defects:'Wall stain\nWardrobe moldy'}];
 s.defects=[{id:'ours',checkout_room_id:'r',description:'Wall stain',source:'utmspace',status:'open',work_scope:'maintenance'},
  {id:'clean',checkout_room_id:'r',description:'Room bad smell',source:'utmspace',status:'open',work_scope:'housekeeping'},
  {id:'done',checkout_room_id:'r',description:'Tap leaking',source:'utmspace',status:'rectified',work_scope:'maintenance'},
  {id:'utm',checkout_room_id:'r',description:'Wardrobe moldy',source:'utmspace',status:'open',work_scope:'utmspace_reference',utmspace_pdf_source:{title:'Reference wardrobe finding B101',sourceId:'DF-2026-0001',originalItem:'Almari',originalFinding:'kulat',pageNumber:2}}];
 s.photos=[{id:'utm-photo',checkout_room_id:'r',defect_id:'utm',kind:'inspection',storage_path:'original-reference.jpg',created_at:s.batch.started_at}];
 const original=JSON.stringify(s),loaded:string[]=[];
 const jpg=await sharp({create:{width:80,height:60,channels:3,background:'#c8b07c'}}).jpeg().toBuffer();
 const bytes=await checkoutBatchPdf(s,'details',async photo=>{loaded.push(String(photo.id));return jpg;});
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const task=getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:true});
 try{
  const doc=await task.promise;let content='';
  for(let page=1;page<=doc.numPages;page++)content+=' '+(await (await doc.getPage(page)).getTextContent()).items.flatMap(item=>'str' in item?[item.str]:[]).join(' ');
  const register=content.indexOf('Defect register'),reference=content.indexOf('Original UTMSPACE reference findings');
  expect(register).toBeGreaterThan(-1);expect(reference).toBeGreaterThan(register);
  expect(content.slice(register,reference)).toContain('Wall stain');
  for(const label of ['Pending Repair','Pending Cleaning','Done']) expect(content.slice(register,reference).replace(/\s+/g,' ')).toContain(label);
  expect(content.slice(register,reference)).not.toContain('Reference wardrobe finding');
  expect(content.slice(reference)).toContain('Reference wardrobe finding B101');
  expect(content).toContain('Almari');expect(content).toContain('kulat');expect(content).toContain('DF-2026-0001');
  expect(content).toContain('Original UTMSPACE source notes');expect(content).toContain('Original photo evidence');
 }finally{await task.destroy();}
 expect(loaded).toEqual(['utm-photo']);expect(JSON.stringify(s)).toBe(original);
},30_000);
it('produces one A4 summary with 33 distinct materials and a complete paginated report including all photos',async()=>{
 const s=empty();s.rooms=[{id:'r',reference_no:'COR-QA',room_no:'101',block:'A',status:'ready_for_occupancy',deleted_at:null,created_at:s.batch.started_at,ready_at:s.batch.closed_at,maintenance_name:'Test Maintenance',cleaner_name:'Test Cleaner',inspection_checklist:null}];
 s.issues=Array.from({length:33},(_,i)=>({id:i+1,inventory_item_id:'i'+i,description:i===0?'PVC Joint 20 mm (Grey Pipe)':'Window Handle Material '+i,unit:i===32?'L':'pcs',inventory_group:i>=30?'cleaner':'building',qty:i+1,checkout_room_id:'r',issued_at:s.batch.started_at,staff_name:'Test Worker',issued_by_name:'Admin'}));
 s.history=Array.from({length:48},(_,i)=>({id:i,checkout_room_id:'r',action:'rectification_completed',actor_name:'QA',created_at:s.batch.started_at,notes:'Event '+i+' - ' + 'This is a full work record. '.repeat(5)}));
 s.photos=Array.from({length:5},(_,i)=>({id:'photo-'+i,checkout_room_id:'r',kind:'completion',storage_path:'photo-'+i+'.jpg',created_at:s.batch.closed_at}));
 const jpg=await sharp({create:{width:640,height:480,channels:3,background:'#c8b07c'}}).jpeg().toBuffer();
 const summary=await checkoutBatchPdf(s,'summary'),details=await checkoutBatchPdf(s,'details',async()=>jpg);
 const summaryPdf=await PDFDocument.load(summary),fullPdf=await PDFDocument.load(details);expect(summaryPdf.getPageCount()).toBe(1);expect(summaryPdf.getPage(0).getSize()).toEqual({width:595.28,height:841.89});expect(fullPdf.getPageCount()).toBeGreaterThan(4);
 await expect(checkoutBatchPdf(s,'details')).rejects.toThrow('photo loader is required');
 if(process.env.CHECKOUT_PDF_QA==='1'){mkdirSync('/tmp/checkout-batch-qa',{recursive:true});writeFileSync('/tmp/checkout-batch-qa/summary.pdf',summary);writeFileSync('/tmp/checkout-batch-qa/details.pdf',details);if(existsSync('/tmp/checkout-batch-qa/live-materials.json')){const live=empty();live.issues=JSON.parse(readFileSync('/tmp/checkout-batch-qa/live-materials.json','utf8')).map((m:Record<string,unknown>,i:number)=>({...m,id:i+1}));writeFileSync('/tmp/checkout-batch-qa/live-summary.pdf',await checkoutBatchPdf(live,'summary'));if(existsSync('/tmp/checkout-batch-qa/live-snapshot.json')){const real=JSON.parse(readFileSync('/tmp/checkout-batch-qa/live-snapshot.json','utf8')) as BatchSnapshot;real.batch.closed_at='2026-11-23T08:00:00Z';real.batch.closed_by_name='QA PREVIEW';writeFileSync('/tmp/checkout-batch-qa/real-data-summary.pdf',await checkoutBatchPdf(real,'summary'));writeFileSync('/tmp/checkout-batch-qa/real-data-layout.pdf',await checkoutBatchPdf(real,'details',async()=>jpg));}}}
},process.env.CHECKOUT_PDF_QA==='1'?180_000:30_000);

it('keeps archived audit snapshots intact while printing readable operational history and ordinary notes',async()=>{
 const s=empty();
 s.rooms=[{id:'r',reference_no:'COR-HISTORY-QA',room_no:'706',block:'A',status:'second_inspection',deleted_at:null,created_at:s.batch.started_at,ready_at:null,maintenance_name:null,cleaner_name:null,inspection_checklist:null}];
 const historicMaintenance='5ef5b933-d80a-46c5-b91b-50e13fae78fe',unavailableCleaner='83d56c84-6e2f-4370-88a4-34354126e0f9',paintingTask='56faa3b5-2231-46d0-bf80-ad2c0c75b598';
 const audit=JSON.stringify({reason:'Kevin confirmed cleaning only. Awaiting Cleaner assignment.',beforeRoom:{id:'internal-room-id',fileHash:'private-source-hash'},afterRoom:{snapshot:'UNRENDERABLE_AUDIT_SNAPSHOT'.repeat(500)},beforeDefect:{work_scope:'maintenance'},afterDefect:{work_scope:'housekeeping'}});
 s.history=[
  {id:'scope',checkout_room_id:'r',action:'odour_reclassified_to_housekeeping',actor_name:'KEVIN LEE',created_at:s.batch.started_at,notes:audit},
  {id:'repair',checkout_room_id:'r',action:'rectification_completed',actor_name:'Test Maintenance',created_at:s.batch.started_at,notes:'Replaced faulty tap. Checked for leaks.'},
  {id:'assignment',checkout_room_id:'r',action:'bulk_assigned',actor_name:'Test Admin',created_at:s.batch.started_at,notes:'maintenance assigned to '+historicMaintenance},
  {id:'clean-assignment',checkout_room_id:'r',action:'bulk_assigned',actor_name:'Test Admin',created_at:s.batch.started_at,notes:'cleaner assigned to '+unavailableCleaner},
  {id:'paint',checkout_room_id:'r',action:'painting_defects_rectified',actor_name:'Test Admin',created_at:s.batch.started_at,notes:'Painting task '+paintingTask+' (GW): 1 matching defects rectified.'},
  {id:'sync',checkout_room_id:'r',action:'pdf_english_title_synchronized',actor_name:'Test Admin',created_at:s.batch.started_at,notes:'English titles synchronized to the saved defect wording requested by Kevin. Descriptions and source findings unchanged. '+JSON.stringify([{title:'Wall damp B108',previousTitle:'Wall moldy B108',defectId:'private-defect-id',sourceId:'DF-2026-1078'}])},
  {id:'empty',checkout_room_id:'r',action:'record_created',actor_name:'Test Admin',created_at:s.batch.started_at,notes:null}
 ];
 const original=JSON.stringify(s);
 const bytes=await checkoutBatchPdf(s,'details',undefined,new Map([[historicMaintenance,'Historical Maintenance QA']]));
 if(process.env.CHECKOUT_PDF_QA==='1'){mkdirSync('/tmp/checkout-batch-qa',{recursive:true});writeFileSync('/tmp/checkout-batch-qa/history.pdf',bytes);}
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const task=getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:true});
 try{
  const doc=await task.promise;let content='';
  for(let page=1;page<=doc.numPages;page++)content+=' '+(await (await doc.getPage(page)).getTextContent()).items.flatMap(item=>'str' in item?[item.str]:[]).join(' ');
  content=content.replace(/\s+/g,' ');
  expect(content).toContain('Complete work history');
  expect(content).toMatch(/Odour (?:assigned|moved) to housekeeping/);
  expect(content).toContain('Kevin confirmed cleaning only. Awaiting Cleaner assignment.');
  expect(content).toContain('KEVIN LEE');
  expect(content).toContain('Replaced faulty tap. Checked for leaks.');
  expect(content).toContain('Test Maintenance');
  expect(content).toContain('No note recorded');
  expect(content).toContain('Maintenance assigned to Historical Maintenance QA.');
  expect(content).toContain('Cleaner assigned.');
  expect(content).toContain('1 matching defect rectified');
  expect(content).toContain('General Worker');
  expect(content).toContain('English titles updated');
  expect(content).toContain('Wall damp B108');
  expect(content).not.toMatch(/beforeRoom|afterRoom|internal-room-id|private-source-hash|UNRENDERABLE_AUDIT_SNAPSHOT|previousTitle|private-defect-id/);
  for(const id of [historicMaintenance,unavailableCleaner,paintingTask])expect(content).not.toContain(id);
  expect(doc.numPages).toBeLessThan(10);
 }finally{await task.destroy();}
 expect(JSON.stringify(s)).toBe(original);
},30_000);


it('counts an occupied-room administrative Ready closure without claiming actual cleaner completion',async()=>{
 const {A706_OCCUPANCY_EXCEPTION_REMARK}=await import('./checkout-occupancy-exception');
 const s=empty();
 const room={reference_no:'COR',room_no:'A706',block:'A',status:'ready_for_occupancy',deleted_at:null,created_at:s.batch.started_at,ready_at:s.batch.closed_at,maintenance_name:null,cleaner_name:'Ariffin',inspection_checklist:null};
 s.rooms=[{...room,id:'occupied',occupancy_exception:A706_OCCUPANCY_EXCEPTION_REMARK},{...room,id:'actual',room_no:'A707'}];
 s.defects=[{id:'skipped-cleaning',checkout_room_id:'occupied',description:'Room still smells musty',status:'open',source:'utmspace',work_scope:'housekeeping',utmspace_pdf_source:{occupancyException:true}}];
 s.history=[{id:'occupied-ready',checkout_room_id:'occupied',action:'occupancy_exception_ready',notes:A706_OCCUPANCY_EXCEPTION_REMARK,actor_name:'Test Admin',created_at:s.batch.closed_at}];
 const original=JSON.stringify(s);
 expect(batchSummary(s)).toMatchObject({total:2,ready:2,cleaned:1});
 const bytes=await checkoutBatchPdf(s,'details');
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const task=getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:true});
 try {
  const doc=await task.promise;let content='';
  for(let page=1;page<=doc.numPages;page++)content+=' '+(await (await doc.getPage(page)).getTextContent()).items.flatMap(item=>'str' in item?[item.str]:[]).join(' ');
  content=content.replace(/\s+/g,' ');
  expect(content).toContain('Room still smells musty');
  expect(content).toContain('Not performed — already occupied');
  expect(content).toContain('Cleaning not performed — already occupied');
  expect(content).toContain(A706_OCCUPANCY_EXCEPTION_REMARK);
 }finally{await task.destroy();}
 expect(JSON.stringify(s)).toBe(original);
},30_000);
