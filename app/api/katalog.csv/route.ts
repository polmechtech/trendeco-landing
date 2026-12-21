import { getOfferPath, isTemporarilyUnavailable } from "@/lib/allegro";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Offer = {
  id: string; name: string; price: string; currency: string; stock: number;
  description?: string; gtin?: string; category?: string; image: string;
  images?: {url: string}[];
  parameters?: {name: string; values?: string[]}[];
  descriptionSections?: {items?: {type: string; url?: string}[]}[];
};

const base = "https://trendeco.eu/api/allegro/offers";
async function catalog(url: string): Promise<Offer[]> {
  const res = await fetch(url, {cache: "no-store", signal: AbortSignal.timeout(45000)});
  if (!res.ok || res.headers.get("x-allegro-cache") === "stale") throw Error("Source unavailable");
  const items = await res.json();
  if (!Array.isArray(items) || !items.length) throw Error("Empty catalog");
  return items;
}

function cell(value: string) {
  const s = value.replace(/<[^<>]{1,120}>/g, " ").replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();
  return '"' + (/^[=+@-]/.test(s) ? "'" : "") + s.replace(/"/g, '""') + '"';
}

function row(p: Offer, site: string) {
  const price = Number(p.price);
  if (!/^\d+$/.test(p.id) || !p.name?.trim() || p.currency !== "PLN" ||
      !Number.isFinite(price) || price <= 0 || !Number.isInteger(p.stock) || p.stock < 0 ||
      !/^https:\/\//.test(p.image)) throw Error("Incomplete offer");
  const photos = new Set([p.image, ...(p.images || []).map(i => i.url),
    ...(p.descriptionSections || []).flatMap(s => (s.items || [])
      .filter(i => i.type === "IMAGE").map(i => i.url || ""))]);
  const extra = [...photos].filter(url => url !== p.image && /^https:\/\//.test(url));
  const params = (p.parameters || []).filter(t => t.values?.length);
  const sku = params.find(t => t.name === "Kod producenta")?.values?.[0];
  const available = p.stock > 0 && !isTemporarilyUnavailable(p.id);
  return ["EK-"+p.id, site, sku || "", p.gtin || "", p.name, p.category || "",
    p.description || "", params.map(t => t.name+" – "+t.values?.join(", ")).join(" | "),
    price.toFixed(2), "PLN", available ? "in_stock" : "out_of_stock",
    "https://"+site+getOfferPath(p), p.image, extra.join("|")];
}

export async function GET() {
  try {
    const [trend, widia] = await Promise.all([catalog(base),
      catalog("https://widia.tech/api/allegro/offers")]);
    // Exclude the four shared drive and splitter listings from partner exports.
    const excluded = new Set(["19044041381","18878600668","18690927460","18690919967"]);
    const rows = new Map<string,string[]>();
    for (const [site, items] of [["trendeco.eu",trend],["widia.tech",widia]] as const) {
      for (const p of items) {
        if (excluded.has(p.id) || /polmech\.tech/i.test(p.name)) continue;
        rows.set(p.id, row(p,site));
      }
    }
    const header = ["id","sklep","kod_producenta","gtin","nazwa","kategoria","opis","parametry",
      "cena_brutto","waluta","dostepnosc","url","zdjecie","pozostale_zdjecia"];
    const csv = [header,...rows.values()].map(r => r.map(cell).join(";")).join("\r\n");
    return new Response("\uFEFF"+csv+"\r\n", {headers:{
      "Content-Type":"text/csv; charset=utf-8",
      "Content-Disposition":'attachment; filename="Ekogratis.csv"',
      "Cache-Control":"public, max-age=0, s-maxage=300",
      "X-Robots-Tag":"noindex, nofollow",
      "X-Product-Count":String(rows.size)
    }});
  } catch {
    return new Response("Katalog chwilowo niedostępny", {status:503,
      headers:{"Cache-Control":"no-store","Retry-After":"300"}});
  }
}
