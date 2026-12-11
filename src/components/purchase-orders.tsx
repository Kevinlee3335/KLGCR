'use client';
import { activePODraftStore, readPODraft, writePODraft } from '@/lib/po-draft';
import { readCatalog, readHistory } from '@/app/(dashboard)/admin/inventory/purchase-orders/lookup-actions';
import { POItemSearch } from './po-item-search';
import type { CatalogItem, DispatchRow, ReadResult } from '@/lib/purchase-orders/lookup';
import { SignaturePad } from './signature-pad';
import { recentPurchaseOrders } from '@/lib/business-documents';
import { Suspense, use, useEffect, useMemo, useState } from 'react';
import { Pencil, PackageCheck, Eye, CheckCircle } from 'lucide-react';
import './purchase-orders.css';
import { GoodsReceiving } from './po-receiving';
import { receivingLines } from '@/lib/purchase-orders/receipts';
import type { PurchaseOrder, PurchaseOrderInput } from '@/lib/purchase-orders/schema';
type Line=PurchaseOrderInput['items'][number]&{query:string};

type DraftLine = { itemId: string; quantity: number };
type RowResult<T> = ReadResult<T>;
type RowSource<T> = T[] | Promise<RowResult<T>>;
type DeliveryInfo = { byRevision: Record<string, DispatchRow>; failed: boolean };
type SourceProps = { orders: RowSource<PurchaseOrder>; dispatches?: RowSource<DispatchRow> };
type Access = { requester: string; canCreate: boolean; viewerId?: string; canApprove?: boolean };
type FormActions = { busy: boolean; setBusy: (value: boolean) => void; message: string; setMessage: (value: string) => void };
const noDispatches: DispatchRow[] = [];
const noDraft: DraftLine[] = [];
const noItems: CatalogItem[] = [];
const blank = (): Line => ({ itemId: '', query: '', specification: '', quantity: 1, location: '' });
const itemStore = (code: string) => code.startsWith('OFF-') ? 'office' : code.startsWith('CLN-') ? 'cleaner' : 'building';

function useRows<T>(source: RowSource<T>): RowResult<T> {
  return Array.isArray(source) ? { rows: source, failed: false } : use(source);
}

function draftLines(raw?: string): DraftLine[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data) || data.length > 100) return [];
    return data.filter((line): line is DraftLine => line && typeof line.itemId === 'string'
      && /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(line.itemId) && typeof line.quantity === 'number'
      && Number.isFinite(line.quantity) && line.quantity >= 0.01 && line.quantity <= 1000000);
  } catch { return []; }
}

function indexDispatch({ rows, failed }: RowResult<DispatchRow>): DeliveryInfo {
  return { byRevision: Object.fromEntries(rows.map(row => [`${row.order_id}:${row.revision}`,row])), failed };
}

export function PurchaseOrders({orders, requester, canCreate, canApprove = false, viewerId = '',
  dispatches = noDispatches, draft, orderId }: SourceProps & Access & { draft?: string; orderId?: string; }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [editor, setEditor] = useState<{ order: PurchaseOrder | null; version: number }>({ order: null, version: 0 });
  const [receivingOrder, setReceivingOrder] = useState<PurchaseOrder | null>(null);
  const [updates, setUpdates] = useState<PurchaseOrder[]>([]);
  const [approvedDelivery,setApprovedDelivery] = useState<Record<string,Promise<DeliveryInfo>>>({});
  const delivery = useMemo(() => {
    return Array.isArray(dispatches) ? indexDispatch({ rows: dispatches, failed: false }) : Promise.resolve(dispatches).then(indexDispatch);
  }, [dispatches]);

  function updateOrder(order: PurchaseOrder) {
    setUpdates(previous => [order, ...previous.filter(row => row.id !== order.id)]);
    setReceivingOrder(open => open?.id === order.id ? order : open);
  }
  function edit(order: PurchaseOrder | null) {
    setEditor(previous => ({ order, version: previous.version + 1 }));
    setMessage('');
    if (order) window.scrollTo({ top: 0, behavior: 'smooth' });
  }
 async function approve(order:PurchaseOrder){
 if(busy||!window.confirm(`Approve ${order.po_no} using your saved signature? Please review the PDF first.`))return;
 setBusy(true);setMessage('');
 try{const res=await fetch(`/api/purchase-orders/${order.id}/approve`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({expectedRevision:order.revision||1})});const result=await res.json();if(!res.ok)throw Error(result.error);updateOrder(result.order);
 const key = `${result.order.id}:${result.order.revision}`;
 const refreshed = readHistory(1,'',result.order.id).then(response=>indexDispatch(response.dispatch)).catch(()=>({byRevision:{},failed:true}));
 setApprovedDelivery(previous=>({...previous,[key]:refreshed}));
 setMessage(result.deliveryWarning||`${order.po_no} approved. The approved PDF is ready.`);}catch(e){setMessage(e instanceof Error?e.message:'Unable to approve');}finally{setBusy(false);}
 }
  const formActions = { busy, setBusy, message, setMessage };
  return <div className="po-workspace">
    <SignaturePad />
    {canCreate && orderId && !draft && editor.version === 0 ? <button type="button" className="button secondary-button" onClick={()=>edit(null)}>New Purchase Order</button> : canCreate && <FormSection key={editor.version} requester={requester} editing={editor.order} useDraft={editor.version === 0}
        draft={draft} reset={() => edit(null)} onSave={updateOrder} {...formActions} />}
    {receivingOrder && <GoodsReceiving key={receivingOrder.id} order={receivingOrder} onUpdate={updateOrder} onClose={() => setReceivingOrder(null)} />}
    <Suspense fallback={<section className="panel"><h2>Saved Purchase Orders</h2><p role="status">Loading purchase orders…</p></section>}>
      <History source={orders} updates={updates} orderId={orderId} delivery={delivery} approvedDelivery={approvedDelivery}
        busy={busy} canCreate={canCreate} viewerId={viewerId} canApprove={canApprove} approve={approve} edit={edit}
        receive={order => { setReceivingOrder(order); requestAnimationFrame(() => document.querySelector('.po-receiving')?.scrollIntoView({ behavior: 'smooth', block: 'start' })); }} />
    </Suspense>
  </div>;
}

type FormProps = FormActions & {
  requester: string; editing: PurchaseOrder | null; useDraft: boolean; initialItems: DraftLine[];
  reset: () => void; onSave: (order: PurchaseOrder) => void;
};

function FormSection({draft, ...props}: Omit<FormProps,'initialItems'> & {draft?: string}) {
  const [seed,setSeed] = useState<{items: CatalogItem[]; draft: DraftLine[]}>({items: noItems, draft: noDraft});
  const [loading,setLoading] = useState(Boolean(props.editing || props.useDraft && draft));
  const [error,setError] = useState(false);
  const [attempt,setAttempt] = useState(0);
  const {editing,useDraft,setMessage} = props;
  useEffect(() => {
    let current = true;
    async function restore() {
      setError(false);
      if (editing) {
        setLoading(true);
        const items = await readCatalog({ids: editing.items.map(line=>line.itemId)});
        if (current) setSeed({items,draft:noDraft});
        return;
      }
      if (!useDraft) return;
      const linked = draftLines(draft);
      const store = activePODraftStore();
      const stored = readPODraft(store);
      for (const [index,candidates] of [linked,stored].entries()) {
        if (!candidates.length) continue;
        setLoading(true);
        const items = await readCatalog({ids:candidates.map(line=>line.itemId)});
        if (!current) return;
        const byId = new Map(items.map(item=>[item.id,item]));
        const valid = candidates.filter(line=>byId.has(line.itemId) && (index===0 || itemStore(byId.get(line.itemId)!.item_code)===store));
        const stores = new Set(valid.map(line=>itemStore(byId.get(line.itemId)!.item_code)));
        if (valid.length && stores.size === 1) {
          setSeed({items,draft:valid});
          if (index===1) setMessage(`${valid.length} items loaded from your Inventory PO list.`);
          return;
        }
      }
    }
    void restore().catch(()=>{if(current)setError(true);}).finally(()=>{if(current)setLoading(false);});
    return ()=>{current=false;};
  }, [draft, editing, useDraft, setMessage, attempt]);
  if (error) return <p role="alert">Unable to load inventory items. <button type="button" onClick={()=>setAttempt(n=>n+1)}>Retry</button></p>;
  if (loading) return <p role="status">Loading selected inventory items…</p>;
  return <OrderForm {...props} items={seed.items} initialItems={seed.draft}/>;
}

function OrderForm({ items, requester, initialItems, editing, onSave, reset, busy, setBusy, message, setMessage }: FormProps & { items: CatalogItem[] }) {
 const [today] = useState(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date()));
 const [lines, setLines] = useState<Line[]>(() => editing ? editing.items.map(item => ({ ...item, query: item.description })) :
   initialItems.length ? initialItems.map(line => ({ ...line, query: items.find(item => item.id === line.itemId)?.description || '', specification: '', location: '' })) : [blank()]);
 const [date, setDate] = useState(editing?.order_date || today);
 const [store, setStore] = useState(() => itemStore(editing?.items[0]?.code ?? items.find(item => item.id === initialItems[0]?.itemId)?.item_code ?? ''));
 const [name, setName] = useState(editing?.requested_by ?? requester);
 const requestedDate = editing?.requested_date ?? today;
 const [saved, setSaved] = useState<PurchaseOrder | null>(null);
 const [itemsById,setItemsById] = useState(()=>new Map(items.map(item=>[item.id,item])));
 const [requestId,setRequestId]=useState('');
 const change=(i:number,patch:Partial<Line>)=>setLines(old=>old.map((l,n)=>i===n?{...l,...patch}:l));
 async function save(e:React.FormEvent){e.preventDefault();if(busy||saved)return;setBusy(true);setMessage('');
  const key=requestId||crypto.randomUUID();setRequestId(key);
  try {const res=await fetch('/api/purchase-orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({orderId:editing?.id,expectedRevision:editing?.revision||1,requestId:key,date,useSignature:true,requestedBy:name,approvedBy:'',requestedDate,approvedDate:'',items:lines.map(l=>({itemId:l.itemId,specification:l.specification,quantity:l.quantity,location:l.location}))})});
   const result=await res.json();if(!res.ok)throw Error(result.error||'Unable to save');
   try{const submitted=new Set(lines.map(line=>line.itemId));writePODraft(store,readPODraft(store).filter(line=>!submitted.has(line.itemId)));}catch{/* The PO is already saved; browser storage must not turn success into an error. */}
   setSaved(result.order);onSave(result.order);setMessage(`${result.order.po_no} saved successfully. You can review the PO below.`);
  }catch(e){setMessage(e instanceof Error?e.message:'Unable to save. Please retry.');}finally{setBusy(false);}
 }
 return <section className="panel"><div className="section-head"><div><h2>{editing?`Edit ${editing.po_no}`:"Create Purchase Order"}</h2><p className="subtle">Search inventory items, enter quantities and save your PO.</p></div><span className="stock-state">K HOTEL / KLGCR</span></div>
 <form onSubmit={save}>
 <fieldset disabled={busy||!!saved} style={{border:0,padding:0,margin:0}}>
 <div className="po-fields"><label>Inventory<select value={store} onChange={e=>{if(lines.some(l=>l.itemId)&&!window.confirm("Change inventory and clear selected items?"))return;setStore(e.target.value);setLines([blank()]);}}><option value="building">Building Material · James approval</option><option value="office">Office Inventory · Mary approval</option><option value="cleaner">Cleaner Supplies · Mary approval</option></select></label><label>PO Date<input type="date" value={date} onChange={e=>setDate(e.target.value)} required/></label><label>Requested by<input value={name} maxLength={100} onChange={e=>setName(e.target.value)} required/></label></div>
 <div className="table-wrap"><table className="table po-table"><thead><tr><th>No.</th><th>Item Code / Description</th><th>Specification</th><th>Quantity</th><th>Unit</th><th>Location</th><th>Action</th></tr></thead><tbody>{lines.map((l,i)=>{
 const oldItem=editing?.items.find(it=>it.itemId===l.itemId);
 const selected=itemsById.get(l.itemId)||(oldItem?{id:oldItem.itemId,item_code:oldItem.code,description:oldItem.description,unit:oldItem.unit,balance:null}:undefined);
 return <tr key={i}><td>{i+1}</td><td className="po-item-cell"><POItemSearch index={i} store={store} query={l.query} selected={selected}
   onChange={query=>change(i,{query,itemId:''})} onSelect={item=>{setItemsById(old=>new Map(old).set(item.id,item));change(i,{itemId:item.id,query:item.description});}}/></td><td><input aria-label={`Specification ${i+1}`} maxLength={200} value={l.specification} onChange={e=>change(i,{specification:e.target.value})}/></td><td><input aria-label={`Quantity ${i+1}`} type="number" min="0.01" max="1000000" step="0.01" required value={l.quantity} onChange={e=>change(i,{quantity:Number(e.target.value)})} className="po-quantity"/></td><td>{selected?.unit||'—'}</td><td><select aria-label={`Location ${i+1}`} value={l.location} onChange={e=>change(i,{location:e.target.value})}><option value="">Select location</option>{["Block A","Block B","Block C","Block D","BLK A&B","BLK C&D","BLK A-D","External Area","Carpark","Futsal","Gym","Kitchen BLK C","Kitchen BLK D"].map(location=><option key={location} value={location}>{location}</option>)}</select></td><td><button className="button secondary-button" type="button" disabled={lines.length===1} onClick={()=>setLines(old=>old.filter((_,n)=>n!==i))} aria-label={`Remove row ${i+1}`} title="Remove row">−</button></td></tr>;
 })}</tbody></table></div>
 <div className="section-head" style={{marginTop:14}}><button className="button secondary-button" type="button" disabled={lines.length>=100} onClick={()=>setLines(old=>[...old,blank()])}>＋ Add Row</button><button className="button" type="submit" disabled={lines.some(l=>!l.itemId)}>{busy?'Saving…':editing?'Save Changes':'Save PO'}</button></div>
 </fieldset></form>
 {editing&&!saved&&<button className="button secondary-button" type="button" disabled={busy} onClick={reset}>Cancel Edit</button>}{message&&<p role="status">{message}</p>}{saved&&<div className="section-head"><a className="button" href={`/api/purchase-orders/${saved.id}/pdf?view=1`} target="_blank" rel="noopener noreferrer">Review PO</a><button className="button secondary-button" onClick={reset}>New Purchase Order</button></div>}
 </section>;
}

type HistoryProps = {
  source: RowSource<PurchaseOrder>; updates: PurchaseOrder[]; orderId?: string;
  approvedDelivery: Record<string,Promise<DeliveryInfo>>; delivery: DeliveryInfo | Promise<DeliveryInfo>; busy: boolean; canCreate: boolean; canApprove: boolean; viewerId: string;
  approve: (order: PurchaseOrder) => void; edit: (order: PurchaseOrder) => void; receive: (order: PurchaseOrder) => void;
};

function DeliveryStatus({ source, order }: { source: HistoryProps['delivery']; order: PurchaseOrder }) {
  const delivery = 'byRevision' in source ? source : use(source);
  const row = delivery.byRevision[`${order.id}:${order.revision}`];
  return <>
    <small className="po-item-code">Delivery: {row?.status?.replaceAll('_', ' ') || (delivery.failed ? 'Status unavailable' : 'Not queued (historical PO)')}</small>
    {row?.error && <small className="error" role="alert">{row.error}</small>}
    {row?.sent_at && <small className="po-item-code">Sent: {new Date(row.sent_at).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur' })} MYT</small>}
  </>;
}

function History({ source, updates, orderId, delivery, approvedDelivery, busy, canCreate, viewerId, canApprove, approve, edit, receive }: HistoryProps) {
  const initial = useRows(source);
  const initialSearch = orderId ? initial.rows[0]?.po_no || '' : '';
  const [search,setSearch] = useState(initialSearch);
  const [page,setPage] = useState(1);
  const [retry,setRetry] = useState(0);
  const [changed,setChanged] = useState(false);
  const [remote,setRemote] = useState<{page: number; search: string; orders: RowResult<PurchaseOrder>; dispatch: DeliveryInfo}>();
  useEffect(()=>{
    if (!changed) return;
    let current = true;
    const timer=setTimeout(async()=>{
      try{
        const result=await readHistory(page,search);
        if(current)setRemote({page,search,orders:result.orders,dispatch:indexDispatch(result.dispatch)});
      }catch{
        if(current)setRemote({page,search,orders:{rows:[],failed:true},dispatch:{byRevision:{},failed:true}});
      }
    },200);
    return ()=>{current=false;clearTimeout(timer);};
  },[changed,page,search,retry]);
  const visible = changed ? remote?.page===page && remote.search===search ? remote.orders : undefined : initial;
  const rows = visible?.rows ?? [];
  const updated = new Map(updates.map(order=>[order.id,order]));
  const records = rows.map(row=>updated.get(row.id) || row);
  const additions = page === 1 ? updates.filter(order=>!rows.some(row=>row.id===order.id)) : [];
  const matching = recentPurchaseOrders([...additions,...records],search);
  const failed = !changed && initial.failed;
  if (failed) return <p className="error">Purchase Order storage is unavailable. Please try again shortly.</p>;
  return <section className="panel">
    <div className="section-head">
      <div><h2>Saved Purchase Orders</h2>
        <p className="subtle">{search.trim() ? 'Latest 3 matching orders by PO date. Clear search to see all records.' : 'Review the PDF before approval. Changes after approval require approval again.'}</p>
      </div>
      <input type="search" aria-label="Search purchase orders" placeholder="PO number, item code or name…" value={search} maxLength={200} onChange={event => {setChanged(true);setPage(1);setSearch(event.target.value);}} />
    </div>
    <div className="table-wrap">
      <table className="table po-table po-history-table">
        <thead><tr><th>PO No.</th><th>Date</th><th>Requested by</th><th>Items</th><th>Approval</th><th>Actions</th></tr></thead>
        <tbody>{matching.map(order => {
          const receipts = receivingLines(order);
          const designatedApprover = itemStore(order.items[0]?.code || '') === 'building'
            ? 'eeab5f04-30c3-42bd-a095-58e56c814358' : '1767d3e4-c907-45fe-8ed0-e433c0d0dca7';
          return <tr key={order.id}>
            <td><strong>{order.po_no}</strong></td><td>{order.order_date}</td><td>{order.requested_by}</td>
            <td>{order.items.map((item, index) => <div className="po-history-item" key={`${item.itemId}-${index}`}>
              <span>{item.description} × {item.quantity}</span><small>{item.code}</small>
            </div>)}</td>
            <td>{order.approved_at ? <>
              <strong>Approved · {order.approved_by}</strong>
              <small className="po-item-code">{new Date(order.approved_at).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur' })} MYT</small>
              <Suspense fallback={<small className="po-item-code">Delivery: Loading…</small>}><DeliveryStatus order={order} source={approvedDelivery[`${order.id}:${order.revision}`] || (changed && remote ? remote.dispatch : delivery)} /></Suspense>
            </> : <>
              <span>Pending {order.items.some(item => /^(OFF|CLN)-/.test(item.code)) ? 'Mary' : 'James'} approval</span>
              {canApprove && viewerId === designatedApprover && <button className="button" disabled={busy} onClick={() => approve(order)}><CheckCircle aria-hidden="true" />Approve</button>}
            </>}</td>
            <td>
              <div className="po-record-actions">
                {canCreate && <button className="button secondary-button" type="button" disabled={busy} onClick={() => edit(order)}><Pencil aria-hidden="true" />Edit</button>}
                {canCreate && <button className="button secondary-button" type="button" disabled={busy} onClick={() => receive(order)}><PackageCheck aria-hidden="true" />Receive Goods</button>}
                <a className="button secondary-button" href={`/api/purchase-orders/${order.id}/pdf?view=1`} target="_blank" rel="noopener noreferrer"><Eye aria-hidden="true" />Review PO</a>
              </div>
              <small className="po-item-code">Revision {order.revision || 1} · {receipts.every(line => line.remaining === 0) ? 'Fully Received' : receipts.some(line => line.received > 0) ? 'Partially Received' : 'Awaiting Delivery'}</small>
              {receipts.filter(line=>line.excess>0).map(line=><small className="po-item-code" key={line.itemId}>{line.code} · Excess received: {line.excess} {line.unit}</small>)}
            </td>
          </tr>;
        })}</tbody>
      </table>
      {!visible ? <p role="status">Loading purchase orders…</p> : visible.failed ? <p role="alert">Unable to load purchase orders. <button type="button" onClick={()=>{setRemote(undefined);setRetry(n=>n+1);}}>Retry</button></p> : !matching.length && <p>{search.trim() ? 'No matching purchase orders.' : 'No purchase orders saved yet.'}</p>}
    </div>
    {orderId && !changed && <button className="button secondary-button" type="button" onClick={()=>{setSearch('');setChanged(true);}}>View all purchase orders</button>}
    {(!search.trim() && (page>1 || visible?.hasMore)) && <nav aria-label="Purchase order pages">
      <button type="button" className="button secondary-button" disabled={page===1} onClick={()=>{setChanged(true);setPage(p=>p-1);}}>Previous</button>
      <span> Page {page} </span><button type="button" className="button secondary-button" disabled={!visible?.hasMore} onClick={()=>{setChanged(true);setPage(p=>p+1);}}>Next</button>
    </nav>}
  </section>;
}
