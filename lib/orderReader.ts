import {createHash,timingSafeEqual} from "node:crypto";

export type Order = {
  orderNumber:string;createdAt:string;total:number;currency:string;shippingCost:number;payment:string;
  customer:{name:string;phone:string;email:string;street:string;postalCode?:string;city?:string;invoice?:boolean;company?:string;nip?:string;notes?:string};
  shipping?:{method:string;pickupName?:string;pickupCode?:string;street?:string;postalCode?:string;city?:string};
  items:{id?:string;name:string;quantity:number;unitPrice:number}[];
  archive?:boolean;
};
export function auth(req:Request,key?:string){
  const supplied=req.headers.get("authorization")||"";
  const hash=(s:string)=>createHash("sha256").update(s).digest();
  return !!key&&timingSafeEqual(hash(supplied),hash("Bearer "+key));
}
export function out(body:unknown,status=200){
  return Response.json(body,{status,headers:{"Cache-Control":"private, no-store, max-age=0","X-Robots-Tag":"noindex","Vary":"Authorization"}});
}
async function db(...args:(string|number)[]){
  const url=process.env.KV_REST_API_URL||process.env.UPSTASH_REDIS_REST_URL;
  const token=process.env.KV_REST_API_TOKEN||process.env.UPSTASH_REDIS_REST_TOKEN;
  if(!url||!token)throw Error();
  const r=await fetch(url,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(args),cache:"no-store",signal:AbortSignal.timeout(6000)});
  if(!r.ok)throw Error();
  const data=await r.json();
  if(data.error)throw Error();
  return data.result;
}
export async function failed(req:Request){
  try{
    const ip=req.headers.get("x-vercel-forwarded-for")||req.headers.get("x-real-ip")||"unknown";
    const k="admin:orders:attempts:"+createHash("sha256").update(ip).digest("hex");
    const n=await db("EVAL","local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],600) end; return n",1,k);
    return n>15;
  }catch{return false;}
}
const prefixes={widia:"WD",trendeco:"TE",polmech:"PM"};
export type Site=keyof typeof prefixes;
export type Query={site:Site;offset?:number;archive?:boolean;after?:string};
export function valid(q:Query){
  return q&&Object.hasOwn(prefixes,q.site)&&typeof q.site==="string"&&Number.isSafeInteger(q.offset??0)&&(q.offset??0)>=0&&
    (!q.after||typeof q.after==="string"&&/^[a-f0-9-]{36}$/i.test(q.after));
}
export async function readOrders(q:Query){
  const start=q.offset||0,limit=40;
  const lists=["orders:"+q.site,"admin:archive:"+q.site];
  const parts:string[][]=await Promise.all(lists.map(k=>db("LRANGE",k,start,start+limit-1)));
  const ids=[...new Set(parts.flat())].filter(id=>typeof id==="string"&&id.startsWith(prefixes[q.site]+"-")&&/^[A-Z0-9-]{5,64}$/.test(id));
  const rows:Order[]=[];
  let missing=0;
  if(ids.length){
    const data=await db("MGET",...ids.map(id=>"order:"+id),...ids.map(id=>"admin:history:"+id));
    ids.forEach((id,i)=>{
      try{
        const raw=data[i]||data[i+ids.length];
        const order:Order=typeof raw==="string"?JSON.parse(raw):raw;
        if(order?.orderNumber!==id||!order.customer||!Array.isArray(order.items))throw Error();
        rows.push(order);
      }catch{missing++;}
    });
  }
  return {rows,missing,more:parts.some(p=>p.length===limit)};
}
function clean(s:string){
  return s.replace(/<[^>]*>/g,"").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&#039;/g,"'").replace(/&amp;/g,"&").trim();
}
export function parseOrder(html:string,id:string,date:string):Order|null{
  const field=(k:string)=>clean(html.split("<strong>"+k+":</strong>")[1]?.split(/<br|<\/p>/i)[0]||"");
  const items=Array.from(html.matchAll(/<tr>([\s\S]*?)<\/tr>/gi)).flatMap(row=>{
    const cells=Array.from(row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi),m=>clean(m[1]));
    return cells.length===3?[{name:cells[0],quantity:Number(cells[1]),unitPrice:parseFloat(cells[2].replace(",","."))}]:[];
  });
  const price=html.match(/(?:Razem do zapłaty|Wartość produktów):\s*([\d.,]+)\s*([A-Z]{3})/);
  const name=field("Klient"),email=field("E-mail"),phone=field("Telefon");
  if(!name||!email||!items.length||!price||!html.includes("Zamówienie "+id)||!Number.isFinite(Date.parse(date)))return null;
  return {orderNumber:id,createdAt:new Date(date).toISOString(),items,archive:true,total:Number(price[1].replace(",",".")),currency:price[2],
    shippingCost:0,payment:"cash_on_delivery",customer:{name,email,phone,street:field("Adres"),company:field("Firma"),nip:field("NIP"),invoice:!!field("NIP"),notes:field("Uwagi")}};
}
async function mail(path:string){
  const key=process.env.RESEND_ARCHIVE_API_KEY;
  if(!key)throw Error();
  const res=await fetch("https://api.resend.com/emails"+path,{headers:{Authorization:"Bearer "+key},cache:"no-store",signal:AbortSignal.timeout(5500)});
  if(!res.ok)throw Error();
  return res.json();
}
export async function archive(q:Query){
  const page=await mail("?limit=10"+(q.after?"&after="+q.after:""));
  const rows:Order[]=[];
  let missing=0;
  const address=q.site==="widia"?"info@widia.tech":"mail@trendeco.eu";
  for(const m of page.data){
    const num=String(m.subject).match(/^NOWE ZAMÓWIENIE ((?:TE|PM|WD)-\d{8}-[A-Z0-9]{6})$/)?.[1];
    if(!num||!num.startsWith(prefixes[q.site]+"-")||!m.to?.includes(address)||!/^[a-f0-9-]{36}$/i.test(m.id))continue;
    if(await db("EXISTS","order:"+num,"admin:history:"+num))continue;
    await new Promise(resolve=>setTimeout(resolve,600));
    const message=await mail("/"+m.id);
    const order=parseOrder(message.html||"",num,message.created_at);
    if(!order){missing++;continue;}
    await db("EVAL","if redis.call('SET',KEYS[1],ARGV[1],'NX') then redis.call('LPUSH',KEYS[2],ARGV[2]);return 1 end; return 0",2,"admin:history:"+num,"admin:archive:"+q.site,JSON.stringify(order),num);
    rows.push(order);
  }
  return {rows,missing,after:page.has_more?page.data.at(-1)?.id:null};
}
