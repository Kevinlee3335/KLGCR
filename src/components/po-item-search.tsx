'use client';
import { useEffect, useState } from 'react';
import { readCatalog } from '@/app/(dashboard)/admin/inventory/purchase-orders/lookup-actions';
import type { CatalogItem } from '@/lib/purchase-orders/lookup';
import { balanceLabel } from '@/lib/purchase-orders/balance';

export function POItemSearch({ index, store, query, selected, onChange, onSelect }: {
  index: number; store: string; query: string; selected?: CatalogItem;
  onChange: (value: string) => void; onSelect: (item: CatalogItem) => void;
}) {
  const term = selected ? '' : query.trim();
  const [result, setResult] = useState<{store: string; term: string; items: CatalogItem[]; failed?: boolean}>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!term) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const items = await readCatalog({store, term});
        if (current) setResult({store,term,items});
      } catch {
        if (current) setResult({store,term,items:[],failed:true});
      }
    }, 200);
    return () => { current = false; clearTimeout(timer); };
  }, [term, store, retry]);
  const current = result?.store === store && result.term === term ? result : undefined;
  return <div className="po-item-search">
    <input aria-label={`Item ${index + 1}`} value={query} maxLength={200} placeholder="Type win or item code…" onChange={e => onChange(e.target.value)} required/>
    {selected && <><small className="po-item-code">{selected.item_code}</small>
      <small className="po-balance">{balanceLabel(selected.balance, selected.unit)}</small></>}
    {term && <div className="po-item-results">
      {!current ? <p role="status">Searching inventory…</p> : current.failed ?
        <button type="button" onClick={() => {setResult(undefined);setRetry(n=>n+1);}}>Retry inventory search</button> :
        current.items.length ? current.items.map(item => <button className="po-item-option" type="button" key={item.id} onClick={() => onSelect(item)}>
          <span>{item.description}</span><small>{item.item_code}</small></button>) : <p>No matching inventory item.</p>}
    </div>}
  </div>;
}
