import {auth,out,readOrders,archive,valid,type Query} from "@/lib/orderReader";
export const maxDuration=60;
export async function POST(req:Request){
  if(!auth(req,process.env.ORDER_READER_SECRET))return out(null,403);
  const q:Query=await req.json().catch(()=>null);
  if(!valid(q))return out(null,400);
  try{
    if(q.site==="widia")return out(null,400);
    return out(await (q.archive?archive(q):readOrders(q)));
  }catch{return out(null,503);}
}
