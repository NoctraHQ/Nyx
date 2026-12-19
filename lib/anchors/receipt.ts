export interface AnchorReceiptRecord {
  anchorDomain: string; transactionId: string; direction: string; assetCode: string;
  issuer?: string; amount: string; status: string; statusHistory?: Array<{status:string;at:string}>;
  transactionHash?: string; explorerUrl?: string; network: string; memo?: string;
  [key:string]: unknown;
}
export interface AnchorReceipt {
  anchorDomain:string; transactionId:string; direction:string; assetCode:string;
  issuer:string|null; amount:string; status:string; statusHistory:Array<{status:string;at:string}>;
  transactionHash:string|null; explorerUrl:string|null; network:string; isTestnet:boolean;
  memoPresent:boolean;
}
const SECRET=/\bS[A-Z2-7]{55}\b|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const ADDRESS=/\bG[A-Z2-7]{55}\b/g;
function clean(value:unknown,max=160):string{
 if(typeof value!=="string")return "";
 if(SECRET.test(value))throw new Error("Receipt contains a secret-shaped value and was not generated.");
 SECRET.lastIndex=0;
 return value.replace(ADDRESS,x=>x.slice(0,5)+"…"+x.slice(-4)).replace(/[\r\n\t]+/g," ").slice(0,max);
}
export function buildAnchorReceipt(record:AnchorReceiptRecord):AnchorReceipt{
 if(!record||typeof record!=="object")throw new Error("A local anchor record is required.");
 const domain=clean(record.anchorDomain,253);
 if(!domain||/[\u0000-\u001f]/.test(domain))throw new Error("Anchor domain is invalid.");
 const hash=record.transactionHash?clean(record.transactionHash,128):null;
 const link=record.explorerUrl?clean(record.explorerUrl,500):null;
 const safeLink=link&&hash&&/^https:\/\//i.test(link)?link:null;
 return {anchorDomain:domain,transactionId:clean(record.transactionId,256),direction:clean(record.direction,32),
 assetCode:clean(record.assetCode,12),issuer:record.issuer?clean(record.issuer,64).slice(0,5)+"…"+clean(record.issuer,64).slice(-4):null,
 amount:clean(record.amount,80),status:clean(record.status,48),
 statusHistory:(record.statusHistory??[]).slice(0,30).map(x=>({status:clean(x.status,48),at:clean(x.at,48)})),
 transactionHash:hash,explorerUrl:safeLink,network:clean(record.network,24),isTestnet:/testnet/i.test(record.network),
 memoPresent:typeof record.memo==="string"&&record.memo.length>0};
}
export function anchorReceiptText(r:AnchorReceipt):string{
 return ["Nyx anchor receipt",`Anchor: ${r.anchorDomain}`,`Transaction ID: ${r.transactionId}`,`Direction: ${r.direction}`,
 `Asset: ${r.assetCode}`,`Issuer: ${r.issuer??"not supplied"}`,`Amount: ${r.amount}`,`Status: ${r.status}`,
 ...r.statusHistory.map(x=>`History: ${x.status} — ${x.at}`),`Network: ${r.network}`,
 `Memo: ${r.memoPresent?"present (contents withheld)":"none"}`,`Transaction hash: ${r.transactionHash??"not available"}`,
 `Explorer: ${r.explorerUrl??"not available"}`,...(r.isTestnet?["Testnet only — this has no monetary value."]:[])].join("\n");
}
