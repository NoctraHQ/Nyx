import { isValidMemo } from "./stellar/validation";
export const MAX_MEMO_TEMPLATES = 20;
const KEY = "nyx.memo-templates.v1";
export interface MemoTemplate { name: string; memo: string; }
function validName(name:string){const n=name.trim();return n.length>0&&n.length<=32&&/^[\p{L}\p{N}][\p{L}\p{N} _.-]*$/u.test(n)&&!/^(system|admin|nyx|official)(\b|[:_-])/i.test(n);}
export function parseMemoTemplates(raw:string|null):MemoTemplate[]{if(!raw)return[];try{const v:unknown=JSON.parse(raw);return Array.isArray(v)?v.filter((x):x is MemoTemplate=>!!x&&typeof x==="object"&&typeof x.name==="string"&&validName(x.name)&&typeof x.memo==="string"&&isValidMemo(x.memo)).slice(0,MAX_MEMO_TEMPLATES):[]}catch{return[]}}
export function getMemoTemplates(storage:Pick<Storage,"getItem">=localStorage){try{return parseMemoTemplates(storage.getItem(KEY))}catch{return[]}}
export function saveMemoTemplate(name:string,memo:string,storage:Pick<Storage,"getItem"|"setItem">=localStorage){const n=name.trim();if(!validName(n))throw Error("Invalid template name.");if(!isValidMemo(memo))throw Error("Memo must be at most 28 UTF-8 bytes.");const old=getMemoTemplates(storage);if(old.some(x=>x.name.toLowerCase()===n.toLowerCase()))throw Error("A template with that name already exists.");if(old.length>=MAX_MEMO_TEMPLATES)throw Error("Saved-template limit reached.");const next=[...old,{name:n,memo}];try{storage.setItem(KEY,JSON.stringify(next))}catch{throw Error("Could not save template; browser storage may be full.")}return next}
export function deleteMemoTemplate(name:string,storage:Pick<Storage,"getItem"|"setItem">=localStorage){const next=getMemoTemplates(storage).filter(x=>x.name!==name);try{storage.setItem(KEY,JSON.stringify(next))}catch{throw Error("Could not update saved templates.")}return next}
export function applyMemoTemplate(t:MemoTemplate){if(!validName(t.name)||!isValidMemo(t.memo))throw Error("Saved template is no longer valid.");return t.memo}
