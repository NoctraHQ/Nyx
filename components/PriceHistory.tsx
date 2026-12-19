"use client";
import {useEffect,useMemo,useState} from "react";
import {Card,CardTitle} from "./ui/Card";
import {fetchTradeAggregations,aggregationSummary,type AggregationBucket,type Resolution} from "../lib/stellar/aggregations";
interface Asset{assetCode:string;assetIssuer:string}
function scaled(v:string){const [w,f=""]=v.split(".");return BigInt(w)*10_000_000n+BigInt((f+"0000000").slice(0,7))}
export function PriceHistory({assets}:{assets:Asset[]}){
 const [selected,setSelected]=useState(assets[0]?.assetIssuer??"");
 const [resolution,setResolution]=useState<Resolution>("hour");
 const [rows,setRows]=useState<AggregationBucket[]>([]);
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState<string|null>(null);
 const [stale,setStale]=useState(false);
 const asset=assets.find(x=>x.assetIssuer===selected);
 useEffect(()=>{if(!asset){setRows([]);return}const controller=new AbortController();setLoading(true);setStale(rows.length>0);setError(null);fetchTradeAggregations(asset,resolution,controller.signal).then(setRows).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Could not load price history.")}).finally(()=>{if(!controller.signal.aborted){setLoading(false);setStale(false)}});return()=>controller.abort()},[asset?.assetCode,asset?.assetIssuer,resolution]);
 const summary=useMemo(()=>aggregationSummary(rows),[rows]);
 const points=rows.filter(x=>x.tradeCount>0);
 const min=points.reduce((v,x)=>scaled(x.low)<v?scaled(x.low):v,points.length?scaled(points[0].low):0n);
 const max=points.reduce((v,x)=>scaled(x.high)>v?scaled(x.high):v,points.length?scaled(points[0].high):0n);
 const range=max-min||1n;
 let drawing=false; const chart=rows.map((x,i)=>{if(!x.tradeCount){drawing=false;return "";}const point=`${i*100/Math.max(1,rows.length-1)} ${95-Number((scaled(x.close)-min)*80n/range)}`;const command=`${drawing?"L":"M"} ${point}`;drawing=true;return command;}).filter(Boolean).join(" ");
 return <Card><CardTitle>Price history</CardTitle>
 <div className="mb-3 flex flex-wrap gap-3"><label className="text-sm">Trusted asset <select aria-label="Trusted asset" className="ml-2 rounded border p-1" value={selected} onChange={e=>setSelected(e.target.value)}>{assets.map(a=><option key={a.assetIssuer} value={a.assetIssuer}>{a.assetCode}</option>)}</select></label><label className="text-sm">Resolution <select aria-label="Price resolution" className="ml-2 rounded border p-1" value={resolution} onChange={e=>setResolution(e.target.value as Resolution)}><option value="hour">1 hour</option><option value="day">1 day</option></select></label></div>
 <p className="mb-3 text-xs text-warning">Testnet market data may be sparse and is not a reliable monetary price.</p>
 {loading&&<p className="text-xs text-dim">{stale?"Refreshing — showing previous data.":"Loading price history…"}</p>}
 {error&&<p role="alert" className="text-sm text-danger">{error}</p>}
 {summary&&<p className="mb-2 text-sm text-ink">Range {summary.low}–{summary.high} · first close {summary.firstClose} · latest close {summary.lastClose}</p>}
 {points.length>0&&<svg viewBox="0 0 100 100" role="img" aria-label="Closing price chart; see the data table below" className="h-40 w-full overflow-visible"><path d={chart} fill="none" stroke="var(--color-blush-500, #D9606F)" strokeWidth="1.5" vectorEffect="non-scaling-stroke"/></svg>}
 <div className="mt-3 overflow-x-auto"><table className="w-full text-left text-xs"><caption className="mb-2 text-left text-sm font-medium">Hourly/daily OHLC data (price in XLM per asset)</caption><thead><tr><th>Bucket</th><th>Open</th><th>High</th><th>Low</th><th>Close</th><th>Base vol.</th><th>Counter vol.</th><th>Trades</th></tr></thead><tbody>{rows.map(r=><tr key={r.timestamp} className="border-t border-blush-200"><td>{new Date(r.timestamp).toLocaleString()}</td><td>{r.tradeCount?r.open:"No trades"}</td><td>{r.tradeCount?r.high:"—"}</td><td>{r.tradeCount?r.low:"—"}</td><td>{r.tradeCount?r.close:"—"}</td><td>{r.baseVolume}</td><td>{r.counterVolume}</td><td>{r.tradeCount}</td></tr>)}</tbody></table></div>
 </Card>;
}
