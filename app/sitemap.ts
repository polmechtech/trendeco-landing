import type { MetadataRoute } from "next";
import { getOfferPath, type AllegroProduct } from "@/lib/allegro";
import { seoCategories } from "@/lib/seoCategories";
import { seoGuides } from "@/lib/seoGuides";
import { funnyStories } from "@/lib/funnyStories";
export const dynamic = "force-dynamic";
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
 const baseUrl="https://trendeco.eu"; const now=new Date();
 const staticPages:MetadataRoute.Sitemap=[
  {url:baseUrl,lastModified:now,changeFrequency:"hourly",priority:1},
  {url:`${baseUrl}/o-nas`,lastModified:now,changeFrequency:"monthly",priority:.6},
  {url:`${baseUrl}/dostawa`,lastModified:now,changeFrequency:"monthly",priority:.7},
  {url:`${baseUrl}/zwroty-i-reklamacje`,lastModified:now,changeFrequency:"monthly",priority:.7},
  {url:`${baseUrl}/regulamin`,lastModified:now,changeFrequency:"monthly",priority:.5},
  {url:`${baseUrl}/polityka-prywatnosci`,lastModified:now,changeFrequency:"monthly",priority:.5},
  {url:`${baseUrl}/rozrywka`,lastModified:now,changeFrequency:"weekly",priority:.65},
  {url:`${baseUrl}/poradnik`,lastModified:now,changeFrequency:"weekly",priority:.85},
  {url:`${baseUrl}/zabawne-historie`,lastModified:now,changeFrequency:"weekly",priority:.65},
  ...funnyStories.map(story=>({url:`${baseUrl}/zabawne-historie/${story.slug}`,lastModified:now,changeFrequency:"monthly" as const,priority:.6})),
  ...seoGuides.map(guide=>({url:`${baseUrl}/poradnik/${guide.slug}`,lastModified:now,changeFrequency:"monthly" as const,priority:.8})),
  ...seoCategories.map(category=>({url:`${baseUrl}/kategoria/${category.slug}`,lastModified:now,changeFrequency:"daily" as const,priority:.95}))
 ];

 const response = await fetch(`${baseUrl}/api/allegro/offers`, { cache: "no-store" });
 if (!response.ok) throw new Error(`Catalogue unavailable (HTTP ${response.status})`);
 const products: AllegroProduct[] = await response.json();
 const productPages = products.map(product => ({
  url: `${baseUrl}${getOfferPath(product)}`,
  changeFrequency: "hourly" as const,
  priority: .8,
  images: product.image ? [product.image] : undefined,
 }));
 return [...staticPages, ...productPages];
}
