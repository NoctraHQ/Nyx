import {stellarConfig} from "./config";
export type Resolution= "hour"|"day";
export interface AggregationBucket{timestamp:number;open:string;high:string;low:string;close:string;baseVolume:string;counterVolume:string;tradeCount:number}
export interface AggregationPair{assetCode:string;assetIssuer?:string}
const RESOLUTIONS:Record<Resolution,number>={hour:3_600_000,day:86_400_000};
const DECIMALS=7n, SCALE=10n**DECIMALS;
function scaled(v:string):bigint{if(!/^\d+(\.\d{1,7})?$/.test(v))throw Error("Horizon returned an invalid decimal.");const [w,f=""]=v.split(".");return BigInt(w)*SCALE+BigInt((f+"0000000").slice(0,7))}
function decimal(v:bigint):string{const whole=v/SCALE,frac=(v%SCALE).toString().padStart(7,"0").replace(/0+$/,"");return frac?`${whole}.${frac}`:`${whole}`}
export function normalizeAggregations(rows:unknown):AggregationBucket[]{if(!Array.isArray(rows))throw Error("Invalid Horizon aggregation response.");return rows.map(row=>{const r=row as Record<string,unknown>;const timestamp=Number(r.timestamp);const tradeCount=Number(r.trade_count);if(!Number.isSafeInteger(timestamp)||timestamp<0||!Number.isSafeInteger(tradeCount)||tradeCount<0)throw Error("Invalid aggregation bucket metadata.");return{timestamp,open:decimal(scaled(String(r.open))),high:decimal(scaled(String(r.high))),low:decimal(scaled(String(r.low))),close:decimal(scaled(String(r.close))),baseVolume:decimal(scaled(String(r.base_volume))),counterVolume:decimal(scaled(String(r.counter_volume))),tradeCount}})}
export function fillMissingBuckets(rows:AggregationBucket[],resolution:Resolution):AggregationBucket[]{if(rows.length<2)return rows;const step=RESOLUTIONS[resolution],byTime=new Map(rows.map(x=>[x.timestamp,x]));const first=Math.floor(rows[0].timestamp/step)*step,last=Math.floor(rows[rows.length-1].timestamp/step)*step;const result:AggregationBucket[]=[];for(let t=first;t<=last;t+=step)result.push(byTime.get(t)??{timestamp:t,open:"0",high:"0",low:"0",close:"0",baseVolume:"0",counterVolume:"0",tradeCount:0});return result}\nexport function aggregationSummary(rows:AggregationBucket[]){const present=rows.filter(x=>x.tradeCount>0);if(!present.length)return null;return{low:present.reduce((a,b)=>scaled(a.low)<scaled(b.low)?a:b).low,high:present.reduce((a,b)=>scaled(a.high)>scaled(b.high)?a:b).high,firstClose:present[0].close,lastClose:present[present.length-1].close}}
export async function fetchTradeAggregations(pair:AggregationPair,resolution:Resolution,signal?:AbortSignal):Promise<AggregationBucket[]>{
 if(!["hour","day"].includes(resolution))throw Error("Unsupported aggregation resolution.");
 const code=pair.assetCode.trim(),issuer=pair.assetIssuer?.trim();
 if(!/^[A-Za-z0-9]{1,12}$/.test(code)||code==="native"||!issuer||!/^G[A-Z2-7]{55}$/.test(issuer))throw Error("Choose a trusted Stellar asset.");
 const base=new URL("/trade_aggregations",stellarConfig.horizonUrl);
 base.searchParams.set("base_asset_type","native");base.searchParams.set("counter_asset_type",code.length<=4?"credit_alphanum4":"credit_alphanum12");base.searchParams.set("counter_asset_code",code);base.searchParams.set("counter_asset_issuer",issuer);base.searchParams.set("resolution",String(RESOLUTIONS[resolution]));base.searchParams.set("limit","100");base.searchParams.set("order","asc");
 const response=await fetch(base.toString(),{signal,headers:{Accept:"application/json"}});
 if(!response.ok)throw Error(`Horizon aggregation request failed (${response.status}).`);
 const payload=await response.json() as { _embedded?:{records?:unknown}};
 return fillMissingBuckets(normalizeAggregations(payload._embedded?.records??[]),resolution);
}
