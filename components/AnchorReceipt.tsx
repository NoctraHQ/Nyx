"use client";
import {useState} from "react";
import {anchorReceiptText,type AnchorReceipt} from "../lib/anchors/receipt";
import {Button} from "./ui/Button";
import {Card,CardTitle} from "./ui/Card";
export function AnchorReceiptCard({receipt}:{receipt:AnchorReceipt}){
 const [fallback,setFallback]=useState("");
 const [copied,setCopied]=useState(false);
 const plain=anchorReceiptText(receipt);
 const json=JSON.stringify(receipt,null,2);
 const copy=async(value:string)=>{try{await navigator.clipboard.writeText(value);setCopied(true);setFallback("");}catch{setFallback(value);}};
 return <Card><CardTitle>Anchor receipt</CardTitle>
  {receipt.isTestnet&&<p className="mb-3 text-sm text-warning">Testnet only — this has no monetary value.</p>}
  <dl className="space-y-2 text-sm"><div><dt className="text-dim">Anchor</dt><dd className="break-all text-ink">{receipt.anchorDomain}</dd></div><div><dt className="text-dim">Transaction</dt><dd className="break-all text-ink">{receipt.transactionId}</dd></div><div><dt className="text-dim">Status</dt><dd className="text-ink">{receipt.status}</dd></div><div><dt className="text-dim">Memo</dt><dd className="text-ink">{receipt.memoPresent?"Present — contents withheld":"None"}</dd></div></dl>
  <p className="mt-3 text-xs text-dim">Included: anchor, transaction, asset, amount, status, network and available hash. Never included: memo contents, full account addresses, secret keys or authentication tokens.</p>
  <div className="mt-4 flex flex-wrap gap-2"><Button onClick={()=>void copy(plain)}>{copied?"Copied":"Copy text"}</Button><Button variant="secondary" onClick={()=>void copy(json)}>Copy JSON</Button><Button variant="ghost" onClick={()=>window.print()}>Print</Button></div>
  {fallback&&<div className="mt-3" role="alert"><p className="text-sm text-danger">Clipboard unavailable. Select and copy this text manually.</p><textarea readOnly aria-label="Receipt text for manual copying" value={fallback} rows={8} onFocus={e=>e.currentTarget.select()} className="w-full rounded-lg border p-2 text-xs"/></div>}
 </Card>;
}
