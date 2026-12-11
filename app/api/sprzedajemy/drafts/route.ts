import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { Redis } from "@upstash/redis";
import { sprzedajemyEditorial } from "@/lib/sprzedajemyEditorial";
import { sprzedajemyMapping } from "@/lib/sprzedajemyMapping";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const API = "https://sprzedajemy.pl/webapi/v1";
const candidates: Record<string,string> = {
 "19196688670":"Przecinarka kątowa do płytek 45° z pompą",
 "19196446365":"Przystawka do cięcia płytek 45°",
 "19193844598":"Kolumna rozporowa do wiertnicy",
 "19193728816":"Wiertnica ze statywem i kolumną",
 "19180586224":"Wiertnica ze statywem",
 "19109540248":"Klucz przekładniowy do kół",
 "19044041381":"Wyłącznik elektromagnetyczny 400 V",
 "19039712452":"Piła pierścieniowa z prowadnicą 3,5 m",
 "19037581605":"Przedłużenie prowadnicy 100 cm",
 "18983835553":"Frez kopiujący spiralny"
};
function matches(input: unknown, secret: string) {
 if(typeof input!=="string" || !secret || input.length>512) return false;
 const a=Buffer.from(input), b=Buffer.from(secret);
 return a.length===b.length && timingSafeEqual(a,b);
}
function response(data:unknown,status=200) {
 return NextResponse.json(data,{status,headers:{"Cache-Control":"no-store"}});
}
export async function GET(){
 const entries=Object.entries(candidates).map(([id,name])=>'<label style="display:block;margin:10px 0"><input type="checkbox" name="product" value="'+id+'"> '+name+'</label>').join("");
 return new Response(`<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Sprzedajemy — nowe ogłoszenia</title><body style="font:17px system-ui;max-width:760px;margin:40px auto;padding:0 20px"><h1>Sprzedajemy.pl — nieaktywne ogłoszenia</h1><p>Sprawdź zakładki aktywne i nieaktywne w swoim koncie. Zaznacz wyłącznie towary, których jeszcze nie ma. Istniejące ogłoszenia nie będą zmieniane. Jeżeli API zwraca 401 dla nieznanego identyfikatora, sprawdzamy autoryzację na znanym ogłoszeniu, a następnie polegamy na Twoim potwierdzeniu braku duplikatu. Najpierw wybierz jeden towar testowy.</p><p><a href="/api/sprzedajemy/export-preview">Podgląd aktualnych danych produktów</a></p><form id="form"><label>Hasło administracyjne <input name="secret" type="password" required autocomplete="off"></label>${entries}<label><input type="checkbox" name="confirmed" required> Potwierdzam, że zaznaczone towary nie mają ogłoszeń aktywnych ani nieaktywnych.</label><p><button type="submit">Utwórz nieaktywne ogłoszenia</button></p></form><pre id="result" style="white-space:pre-wrap"></pre><script>
document.getElementById('form').addEventListener('submit',async function(e){
 e.preventDefault(); const f=e.currentTarget, data=new FormData(f), ids=data.getAll('product'), out=document.getElementById('result'), button=f.querySelector('button');
 if(!ids.length){out.textContent='Wybierz produkty.';return;}
 button.disabled=true;out.textContent='';
 try{for(const id of ids){try{const r=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,secret:data.get('secret'),confirmedAbsent:data.get('confirmed')==='on'})});const v=await r.json();out.textContent+=id+' '+JSON.stringify(v)+'\\n';if(!r.ok||v.picturesQueued===false)break;}catch{out.textContent+=id+' Błąd połączenia. Sprawdź konto przed ponowną próbą.\\n';break;}}}finally{button.disabled=false;f.querySelector('[name=secret]').value='';}
});
</script></body></html>`,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Robots-Tag":"noindex, nofollow","Referrer-Policy":"no-referrer","X-Frame-Options":"DENY"}});
}
export async function POST(request:Request){
 try{
 const secret=process.env.SPRZEDAJEMY_ADMIN_SECRET?.trim();
 const token=process.env.SPRZEDAJEMY_API_TOKEN?.trim();
 if(process.env.VERCEL_ENV!=="production"||!secret||!token) return response({error:"Not configured for production"},503);
 if(request.headers.get("origin")!=="https://trendeco.eu")return response({error:"Invalid origin"},403);
 const {id,secret:input,confirmedAbsent}=await request.json();
 if(!matches(input,secret))return response({error:"Unauthorized"},401);
 if(typeof id!=="string"||!Object.hasOwn(candidates,id)||confirmedAbsent!==true)return response({error:"Choose an allowed product and confirm absence"},400);
 const redis=new Redis({url:process.env.KV_REST_API_URL!,token:process.env.KV_REST_API_TOKEN!});
 const recorded=await redis.get("sprzedajemy:draft:created:"+id);
 if(recorded)return response({status:"skipped",reason:"previously_created",offerId:recorded});
 const lock=await redis.set("sprzedajemy:draft:lock:"+id,"1",{nx:true,ex:180});
 if(!lock)return response({error:"Recently requested; check account before retrying"},409);
 const headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const externalId="trendeco_"+id;
 const details=await fetch(API+"/offer-details?external_id="+encodeURIComponent(externalId),{headers,cache:"no-store"});
 if(details.ok)return response({status:"skipped",reason:"external_id_exists"});
 if(details.status===401){
   // Observed: a known owned offer returns 200, but an unknown external ID returns 401.
   // 401 is not proof of absence. Require the user's explicit account check (above)
   // and verify the same credential against a known offer before attempting creation.
   const control=await fetch(API+"/offer-details?external_id=trendeco_18550962217",{headers,cache:"no-store"});
   if(!control.ok)return response({error:"API authorization control failed",apiStatus:control.status},502);
   const known=await control.json();
   if(String(known?.offerId)!=="73973330")return response({error:"Unexpected API account; no offer created"},502);
 }else if(details.status!==404)return response({error:"Cannot verify absence",apiStatus:details.status},502);
 const catalog=await fetch("https://trendeco.eu/api/catalog",{cache:"no-store"});
 if(!catalog.ok)return response({error:"Catalog unavailable"},502);
 const data=await catalog.json();
 const products=Array.isArray(data)?data:data.products;
 const p=products?.find((x:any)=>String(x.id)===id);
 if(!p||!Number.isFinite(Number(p.price))||Number(p.price)<=0)return response({error:"Invalid catalog item"},422);
 const pictures=(p.images??[]).map((x:any)=>typeof x==="string"?x:x.url).filter((x:any)=>typeof x==="string"&&x.startsWith("https://")).slice(0,12);
 if(!pictures.length)return response({error:"No product pictures"},422);
 const editorial=sprzedajemyEditorial(p), mapping=sprzedajemyMapping(id,p.price);
 const created=await fetch(API+"/create-offer",{method:"POST",headers,cache:"no-store",body:JSON.stringify({externalId,title:editorial.title,description:editorial.description,categoryId:mapping.categoryId,locationId:28024,isActive:false,attributes:Object.entries(mapping.attributes).map(([id,value])=>({id,value}))})});
 if(!created.ok)return response({error:"Create failed; verify account before retrying",apiStatus:created.status},502);
 const offer=await created.json();
 if(!offer?.offerId)return response({error:"Creation result uncertain; check account"},502);
 await redis.set("sprzedajemy:draft:created:"+id,String(offer.offerId));
 if(offer.isActive!==false)return response({status:"created_status_unverified",offerId:offer.offerId,warning:"Check activation state manually; no activation request was sent"},502);
 const add=await fetch(API+"/add-offer-pictures-batch",{method:"POST",headers,cache:"no-store",body:JSON.stringify([{offerId:Number(offer.offerId),pictures}])});
 return response({status:"created_inactive",offerId:offer.offerId,picturesQueued:add.ok,picturesRequested:pictures.length});
 }catch{return response({error:"Request failed; check account before retrying"},500);}
}
