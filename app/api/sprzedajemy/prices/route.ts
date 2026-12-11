import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { Redis } from "@upstash/redis";
import { sprzedajemyLinks } from "@/lib/sprzedajemyLinks";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const API = "https://sprzedajemy.pl/webapi/v1";
const KEY="sprzedajemy:price-sync:v1:";
const PAGE=100;
const MAX_BATCH=8;
const redis=Redis.fromEnv();

type Listing={offerId:number;externalId?:string;title:string;price:number;source:string;isActive:boolean};
type Attr={id:string;value:string|number|boolean};
type Product={id:string;price:string|number;currency:string;name:string};
type Row={id:string;offerId:number;title:string;active:boolean;oldPrice:number;newPrice:number};
function equalSecret(input:unknown,expected:string|undefined){
 if(typeof input!=="string"||!expected||input.length>1024)return false;
 const a=Buffer.from(input),b=Buffer.from(expected);
 return a.length===b.length&&timingSafeEqual(a,b);
}
function response(data:unknown,status=200){return NextResponse.json(data,{status,headers:{"Cache-Control":"no-store","X-Robots-Tag":"noindex, nofollow"}});}
function price(v:unknown){if(typeof v!=="string"&&typeof v!=="number")return null;const n=Number(v);return Number.isFinite(n)&&n>=1&&n<100000000?Math.round(n*100)/100:null;}
function ids(p:any){return Array.isArray(p?.pictures)?p.pictures.map((x:any)=>String(x.pictureId)):null;}
function attrs(p:any):Attr[]|null{
 if(!Array.isArray(p?.attributesValues))return null;
 const a=p.attributesValues;
 if(a.some((x:any)=>typeof x?.id!=="string"||!["string","number","boolean"].includes(typeof x.value)))return null;
 if(new Set(a.map((x:any)=>x.id)).size!==a.length)return null;
 return a.map((x:any)=>({id:x.id,value:x.value}));
}
function stable(a:Attr[]){return JSON.stringify(a.filter(x=>x.id!=="price").sort((x,y)=>x.id.localeCompare(y.id)));}
async function api(path:string,token:string,init:RequestInit={}){
 const r=await fetch(API+path,{...init,cache:"no-store",headers:{Authorization:"Bearer "+token,Accept:"application/json","Content-Type":"application/json"}});
 if(!r.ok){
  const payload=await r.json().catch(()=>null);
  const safe=(v:unknown)=>typeof v==="string"?v.replace(/webapi_[a-z0-9]+|Bearer\s+\S+/gi,"[redacted]").slice(0,200):"";
  const details=Array.isArray(payload?.details)?payload.details.slice(0,30).map((x:any)=>({field:safe(x?.field),error:safe(x?.error)})):[];
  const msg=safe(payload?.message??payload?.error);
  throw Error("Sprzedajemy HTTP "+r.status+" ("+path.split("?")[0]+")"+(msg?": "+msg:"")+(details.length?" | "+JSON.stringify(details):""));
 }
 return r.json();
}
async function getRows(token:string,cron:string){
 const src=await fetch("https://trendeco.eu/api/allegro/offers?price-sync=1",{cache:"no-store",headers:{Authorization:"Bearer "+cron}});
 if(!src.ok)throw Error("Fresh Allegro prices HTTP "+src.status);
 const snapshot=await src.json();
 if(snapshot.source!=="Allegro"||!Array.isArray(snapshot.products)||!snapshot.products.length||!Number.isFinite(Date.parse(snapshot.fetchedAt))||Math.abs(Date.now()-Date.parse(snapshot.fetchedAt))>120000)throw Error("Invalid fresh Allegro snapshot");
 const products=new Map<string,Product>();
 for(const p of snapshot.products){if(typeof p.id==="string"&&p.currency==="PLN"&&price(p.price)!==null){if(products.has(p.id))throw Error("Duplicate Allegro ID");products.set(p.id,p);}}
 const listings:Listing[]=[];
 let expected=-1;
 for(let offset=0;offset<10000;offset+=PAGE){
  const b=await api("/user-offers-list?offset="+offset,token);
  if(!Array.isArray(b.offers)||!Number.isInteger(b.count)||b.count<0||b.count>10000)throw Error("Invalid Sprzedajemy listing response");
  if(expected===-1)expected=b.count;else if(expected!==b.count)throw Error("Offer count changed during scan");
  listings.push(...b.offers);
  if(listings.length>=expected)break;
  if(b.offers.length!==PAGE)throw Error("Incomplete Sprzedajemy pagination");
 }
 if(listings.length!==expected||new Set(listings.map(x=>x.offerId)).size!==listings.length)throw Error("Incomplete or duplicate Sprzedajemy list");
 const links=new Map<string,string>(Object.entries(sprzedajemyLinks).map(([id,url])=>[url.match(/nr(\d+)$/)?.[1]??"",id]));
 const rows:Row[]=[];const unchanged:Row[]=[];const skipped:{offerId:number;reason:string}[]=[];
 const found=new Map<string,number>();
 const mapped=listings.map(o=>{
  const external=typeof o.externalId==="string"?o.externalId.match(/^trendeco_(\d+)$/)?.[1]:undefined;
  const linked=links.get(String(o.offerId));
  const id=external??linked;
  if(id)found.set(id,(found.get(id)??0)+1);
  return {o,id,conflict:!!external&&!!linked&&external!==linked};
 });
 for(const {o,id,conflict} of mapped){
  const p=id?products.get(id):undefined;
  const old=price(o.price),next=price(p?.price);
  if(!id||conflict||found.get(id)!==1||!p||old===null||next===null||typeof o.isActive!=="boolean"||!Number.isInteger(o.offerId)||o.source!=="webapi"){skipped.push({offerId:o.offerId,reason:conflict?"mapping_conflict":id&&found.get(id)!>1?"duplicate_mapping":!id?"unmapped":!p?"no_current_Allegro_price":o.source!=="webapi"?"non_webapi_offer":"invalid_data"});continue;}
  const row={id,offerId:o.offerId,title:o.title,active:o.isActive,oldPrice:old,newPrice:next};
  if(old===next)unchanged.push(row);else rows.push(row);
 }
 return {checked:listings.length,matched:rows.length+unchanged.length,unchanged:unchanged.length,rows,skipped,sourceFetchedAt:snapshot.fetchedAt};
}
async function update(row:Row,token:string){
 const path="/offer-details?offer_id="+row.offerId;
 const before=await api(path,token),a=attrs(before),pics=ids(before);
 if(String(before.offerId)!==String(row.offerId)||!a||!pics||typeof before.title!=="string"||typeof before.description!=="string"||!Number.isInteger(before.categoryId)||typeof before.isActive!=="boolean"||before.isActive!==row.active)throw Error("Incomplete or changed offer details");
 if(price(a.find(x=>x.id==="price")?.value)!==row.oldPrice)throw Error("Price changed since scan");
 const body={offerId:row.offerId,title:before.title,description:before.description,categoryId:before.categoryId,...(Number.isInteger(before.locationId)?{locationId:before.locationId}:{}),attributes:a.map(x=>x.id==="price"?{...x,value:row.newPrice}:x)};
 // The documented edit endpoint requires existing content plus complete attributes. No activation call.
 await redis.set(KEY+"pending",{...row,at:new Date().toISOString()});
 try{
  await api("/edit-offer?offer_id="+row.offerId,token,{method:"PUT",body:JSON.stringify(body)});
 }catch(e){
  const message=e instanceof Error?e.message:"Unknown edit failure";
  await redis.set(KEY+"lastError",{offerId:row.offerId,error:message,at:new Date().toISOString()});
  // A rejected validation request may be cleared only after verifying the original content and price.
  if(message.startsWith("Sprzedajemy HTTP 400 ")){
   const current=await api(path,token).catch(()=>null),ca=attrs(current);
   if(current&&ca&&String(current.offerId)===String(before.offerId)&&price(ca.find(x=>x.id==="price")?.value)===row.oldPrice&&stable(ca)===stable(a)&&current.title===before.title&&current.description===before.description&&current.categoryId===before.categoryId&&current.isActive===before.isActive&&current.locationId===before.locationId&&current.sellerName===before.sellerName&&current.phoneNumber===before.phoneNumber&&JSON.stringify(ids(current))===JSON.stringify(pics))await redis.del(KEY+"pending");
  }
  throw e;
 }
 const after=await api(path,token),b=attrs(after);
 const verified=String(after.offerId)===String(row.offerId)&&!!b&&price(b.find(x=>x.id==="price")?.value)===row.newPrice&&stable(a)===stable(b)&&after.title===before.title&&after.description===before.description&&after.categoryId===before.categoryId&&after.isActive===before.isActive&&after.locationId===before.locationId&&after.sellerName===before.sellerName&&after.phoneNumber===before.phoneNumber&&JSON.stringify(ids(after))===JSON.stringify(pics);
 if(!verified)throw Error("Post-edit verification failed; inspect offer "+row.offerId);
 const entry={...row,at:new Date().toISOString(),verified:true};
 await redis.lpush(KEY+"history",entry);await redis.ltrim(KEY+"history",0,499);
 await redis.del(KEY+"pending");
 return entry;
}
async function run(mode:"preview"|"sync"|"disable"|"enable"){
 const token=process.env.SPRZEDAJEMY_API_TOKEN?.trim(),cron=process.env.CRON_SECRET;
 if(process.env.VERCEL_ENV!=="production"||!token||!cron)return response({error:"Not configured for production"},503);
 if(mode==="disable"){await redis.set(KEY+"disabled",true);return response({enabled:false});}
 if(mode==="enable"){
  const pending=await redis.get<Row>(KEY+"pending");
  if(pending){
   if(await redis.get(KEY+"lock"))return response({error:"Sync is running"},409);
   const current=await api("/offer-details?offer_id="+pending.offerId,token);
   const a=attrs(current),currentPrice=price(a?.find(x=>x.id==="price")?.value);
   if(String(current.offerId)!==String(pending.offerId)||currentPrice!==pending.oldPrice||current.isActive!==pending.active)return response({error:"Unverified write remains; inspect account before resuming",offerId:pending.offerId,expectedOldPrice:pending.oldPrice,currentPrice},409);
   // The administrator explicitly confirmed inspection of the original offer.
   await redis.del(KEY+"pending");
  }
  await redis.del(KEY+"disabled");return response({enabled:true});
 }
 const disabled=!!await redis.get(KEY+"disabled"),pending=await redis.get(KEY+"pending"),pilot=!!await redis.get(KEY+"pilot");
 if(mode==="sync"&&(disabled||pending))return response({enabled:!disabled,blocked:!!pending,pending,pilotVerified:pilot},409);
 if(mode==="preview"){const report=await getRows(token,cron);return response({...report,pilotVerified:pilot,enabled:!disabled,pending,lastError:await redis.get(KEY+"lastError"),history:await redis.lrange(KEY+"history",0,19)});}
 const lock=await redis.set(KEY+"lock","1",{nx:true,ex:180});
 if(!lock)return response({error:"Another sync is running"},409);
 try{
  const report=await getRows(token,cron);
  const updated=[];
  // First actual write is a one-off pilot. Only after verified readback may later runs edit batches.
  for(const row of report.rows.slice(0,pilot?MAX_BATCH:1)){
   if(await redis.get(KEY+"disabled"))break;
   // Large changes require manual review; never silently propagate a likely price error.
   if(Math.abs(row.newPrice-row.oldPrice)/row.oldPrice>0.5){await redis.set(KEY+"disabled",true);return response({...report,updated,error:"Price difference over 50%; synchronization paused",offerId:row.offerId},409);}
   updated.push(await update(row,token));
   if(!pilot)await redis.set(KEY+"pilot",true);
  }
  const result={checked:report.checked,matched:report.matched,unchanged:report.unchanged,changesDetected:report.rows.length,updated,skipped:report.skipped.length,pilotVerified:pilot||updated.length>0,at:new Date().toISOString()};
  await redis.set(KEY+"last",result);return response(result);
 }catch(e){await redis.set(KEY+"disabled",true);return response({error:e instanceof Error?e.message:"Sync failed",paused:true},502);}
 finally{await redis.del(KEY+"lock");}
}
export async function GET(request:Request){
 const header=request.headers.get("authorization");
 if(header){
  const cron=process.env.CRON_SECRET;
  if(!cron||!equalSecret(header,"Bearer "+cron))return response({error:"Unauthorized"},401);
  return run("sync");
 }
 return new Response(`<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Synchronizacja cen Sprzedajemy</title><body style="font:17px system-ui;max-width:900px;margin:40px auto;padding:0 20px"><h1>Synchronizacja cen Sprzedajemy.pl</h1><p>Źródło: aktualne ceny Allegro w PLN. Zmieniane są tylko ceny powiązanych ofert. Pierwsza zmiana jest testowa; kolejne wykonują maksymalnie 8 aktualizacji. Różnice powyżej 50% blokują automat do sprawdzenia.</p><form id="f"><label>Hasło administracyjne <input name="secret" type="password" required autocomplete="off"></label><p><button value="preview">Sprawdź różnice (bez zmian)</button> <button value="sync">Synchronizuj teraz</button> <button value="disable">Wstrzymaj</button> <button value="enable">Wznów</button></p></form><pre id="result" style="white-space:pre-wrap"></pre><script>document.getElementById('f').addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget,mode=e.submitter.value,out=document.getElementById('result');if(mode==='sync'&&!confirm('Zaktualizować ceny powiązanych ofert?'))return;if(mode==='enable'&&!confirm('Jeśli poprzednia aktualizacja nie powiodła się, sprawdź najpierw treść, zdjęcia i cenę tej oferty w Sprzedajemy. Potwierdzasz sprawdzenie i wznowienie?'))return;out.textContent='Przetwarzanie…';for(const b of f.querySelectorAll('button'))b.disabled=true;try{const r=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret:f.secret.value,mode})});out.textContent=JSON.stringify(await r.json(),null,2);}catch{out.textContent='Błąd połączenia';}finally{for(const b of f.querySelectorAll('button'))b.disabled=false;}});</script></body></html>`,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Robots-Tag":"noindex, nofollow","X-Frame-Options":"DENY","Referrer-Policy":"no-referrer"}});
}
export async function POST(request:Request){
 if(request.headers.get("origin")!=="https://trendeco.eu")return response({error:"Invalid origin"},403);
 try{const b=await request.json();if(!equalSecret(b.secret,process.env.SPRZEDAJEMY_ADMIN_SECRET?.trim()))return response({error:"Unauthorized"},401);
 if(!["preview","sync","disable","enable"].includes(b.mode))return response({error:"Invalid mode"},400);return await run(b.mode);
 }catch{return response({error:"Request failed"},500);}
}
