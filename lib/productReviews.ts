export type Review = {
  id:string; site:string; sku:string; path:string; name:string;
  body:string; rating:number; date:string;
};
export const endpoint = "https://widia.tech/api/opinie";

export function summary(items:Review[]) {
  if (!items.length) return {};
  const ratingValue = Number((items.reduce((sum,r)=>sum+r.rating,0)/items.length).toFixed(2));
  return {
    aggregateRating:{"@type":"AggregateRating",ratingValue,reviewCount:items.length,bestRating:5,worstRating:1},
    review:items.map(r=>({"@type":"Review",author:{"@type":"Person",name:r.name},
      datePublished:r.date,reviewBody:r.body,reviewRating:{"@type":"Rating",ratingValue:r.rating,bestRating:5,worstRating:1}}))
  };
}

export async function published(site:string,sku:string):Promise<Review[]|null> {
  try {
    const res=await fetch(endpoint+"?"+new URLSearchParams({site,sku}),{
      next:{revalidate:120},signal:AbortSignal.timeout(1800)
    });
    if(!res.ok) return null;
    const items:Review[]=await res.json();
    return Array.isArray(items) && items.every(r=>r.site===site && r.sku===sku) ? items : null;
  } catch { return null; }
}
