export type ProductCategory =
  | "Łuparki"
  | "Budownictwo"
  | "Meblarstwo"
  | "Akcesoria";

export type AllegroProduct = {
  id: string;
  name: string;
  image: string;
  images: Array<{ url: string; order: number }>;
  price: string;
  currency: string;
  stock: number;
  url: string;
  category: ProductCategory;
  description?: string;
  descriptionSections?: unknown;
  parameters: AllegroParameter[];
  gtin?: string;
  sku?: string;
  gpsr?: ProductGpsr;
};

export type AllegroParameter = {
  id?: string;
  name?: string;
  values?: string[];
  valuesIds?: string[];
  rangeValue?: { from?: string; to?: string };
};

export type GpsrAddress = {
  street?: string;
  postalCode?: string;
  city?: string;
  countryCode?: string;
};

export type GpsrContact = {
  email?: string;
  phoneNumber?: string;
  formUrl?: string;
};

export type GpsrParty = {
  name: string;
  address?: GpsrAddress;
  contact?: GpsrContact;
};

export type GpsrAttachment = {
  id: string;
  name?: string;
  url?: string;
};

export type ProductGpsr = {
  manufacturer?: GpsrParty;
  responsiblePerson?: GpsrParty;
  safetyInformation?: {
    type: "TEXT" | "ATTACHMENTS" | "NO_SAFETY_INFORMATION" | string;
    description?: string;
    attachments?: GpsrAttachment[];
  };
};

export const TRENDECO_UI_VERSION = "pobranie-whatsapp-tiktok-v1";

export function classifyProduct(name: string, offerId?: string): ProductCategory {
  // Construction accessories retain their category when Allegro titles change.
  if (offerId === "19193844598" || offerId === "19196446365") return "Budownictwo";
  // TC-58T belongs to accessories regardless of its current Allegro title.
  if (offerId === "19109540248") return "Akcesoria";
  const n = name.toLowerCase();
  if (n.includes("wyłącznik elektromagnetyczny 400v") || n.includes("wylacznik elektromagnetyczny 400v")) return "Łuparki";
  if (n.includes("lamelownica cnc frezarka połączeń zawias chowany") || n.includes("lamelownica cnc frezarka polaczen zawias chowany")) return "Meblarstwo";
  if (n.includes("przedłużenie prowadnicy piły pierścieniowej") || n.includes("przedluzenie prowadnicy pily pierscieniowej")) return "Budownictwo";
  if (
    n.includes("wiertarka") ||
    n.includes("kosz magazynowy") ||
    n.includes("wyłącznik włącznik maszynowy") ||
    n.includes("wylacznik wlacznik maszynowy") ||
    n.includes("podcinak trapezowy") ||
    n.includes("tarcza piła tarczowa widia.tech 200") ||
    n.includes("tarcza pila tarczowa widia.tech 200")
  ) return "Akcesoria";
  if (
    n.includes("cnc") ||
    n.includes("piła stołowa") ||
    n.includes("pila stolowa") ||
    n.includes("stół") ||
    n.includes("stolowa") ||
    n.includes("stołowa")
  ) return "Meblarstwo";
  if (
    n.includes("łupar") ||
    n.includes("rozłupyw") ||
    n.includes("przekładnia") ||
    n.includes("przekladnia")
  ) return "Łuparki";
  if (
    n.includes("piła pierścieniowa") || n.includes("piła pierscieniowa") ||
    n.includes("ring saw") || n.includes("przecinarka") ||
    n.includes("prowadnica do piły") || n.includes("prowadnica 2,5") ||
    n.includes("prowadnica 2.5") || n.includes("beton") || n.includes("żelbet")
  ) return "Budownictwo";
  if (n.includes("piła formatowa") || n.includes("formatowa") || n.includes("okleiniarka")) return "Meblarstwo";
  if (
    n.includes("wał spiralny") || n.includes("wal spiralny") ||
    n.includes("nóż") || n.includes("noże") || n.includes("płytka") || n.includes("frez") ||
    n.includes("przymiar") || n.includes("osłona") || n.includes("oslona")
  ) return "Akcesoria";
  return "Meblarstwo";
}


/** Title presentation only: keeps original Allegro names and product URLs unchanged. */
export function getDisplayProductName(name: string): string {
  const normalized = name.toLocaleLowerCase("pl-PL")
    .replace(/\bpolmech\.tech\b/gi, "POLMECH.TECH")
    .replace(/\bwidia\.tech\b/gi, "WIDIA.TECH")
    .replace(/\btrendeco\b/gi, "TrendEco")
    .replace(/\bjzq\s*250\b/gi, "JZQ250")
    .replace(/\bpromotor\b/gi, "PROMOTOR")
    .replace(/\bcnc\b/gi, "CNC")
    .replace(/\bmdf\b/gi, "MDF")
    .replace(/\bled\b/gi, "LED")
    .replace(/\bgyro\b/gi, "GYRO")
    .replace(/\bauto off\b/gi, "AUTO OFF")
    .replace(/\bip(\d+)\b/gi, "IP$1")
    .replace(/\b(\d+(?:[,.]\d+)?)\s*kw\b/gi, "$1 kW")
    .replace(/\b(\d+(?:[,.]\d+)?)\s*v\b/gi, "$1 V")
    .replace(/\b(\d+(?:[,.]\d+)?)\s*w\b/gi, "$1 W")
    .replace(/\b(\d+(?:[,.]\d+)?)\s*mm\b/gi, "$1 mm")
    .replace(/\b12t\b/gi, "12T")
    .replace(/oklieniark/g, "okleiniark")
    .replace(/\bdo łuparka\b/gi, "do łuparki");
  return normalized.replace(/^([^\p{L}]*)(\p{L})/u, (_, prefix: string, first: string) =>
    prefix + first.toLocaleUpperCase("pl-PL"));
}

export function getAllegroDescriptionImages(product: AllegroProduct): string[] {
  const sections = Array.isArray(product.descriptionSections) ? product.descriptionSections : [];
  const urls = sections.flatMap((section: any) => Array.isArray(section?.items) ? section.items : [])
    .filter((item: any) => item?.type === "IMAGE" && typeof item.url === "string")
    .map((item: any) => item.url.trim())
    .filter((url: string) => /^https:\/\//i.test(url) && url !== product.image);
  return [...new Set(urls)] as string[];
}

export function slugifyOfferName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ł/g, "l")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-+/g, "-")
    .slice(0, 140) || "oferta";
}

export function getOfferPath(product: Pick<AllegroProduct, "id" | "name">): string {
  return `/oferta/${slugifyOfferName(product.name)}-${product.id}`;
}

export function extractOfferId(slug: string): string | null {
  const match = slug.match(/-(\d+)$/);
  return match?.[1] ?? null;
}

export function mapAllegroOffers(data: any): AllegroProduct[] {
  const offers = Array.isArray(data?.offers) ? data.offers : [];
  return offers
    .map((offer: any) => ({
      id: String(offer.id),
      name: String(offer.name ?? ""),
      image: offer.primaryImage?.url ?? "",
      images: offer.primaryImage?.url ? [{ url: offer.primaryImage.url, order: 1 }] : [],
      price: offer.sellingMode?.price?.amount ?? "",
      currency: offer.sellingMode?.price?.currency ?? "PLN",
      stock: Number(offer.stock?.available ?? 0),
      url: `https://allegro.pl/oferta/${offer.id}`,
      category: classifyProduct(String(offer.name ?? ""), String(offer.id)),
      parameters: [],
      sku: offer.external?.id ? String(offer.external.id) : undefined,
    }))
    .filter((product: AllegroProduct) => product.stock > 0);
}

// Temporary stock override for TrendEco only. Remove IDs here when stock is replenished.
export const temporarilyUnavailableOfferIds: ReadonlySet<string> = new Set(["19193844598", "19193728816"]);
export function isTemporarilyUnavailable(offerId: string): boolean { return temporarilyUnavailableOfferIds.has(offerId); }
export function availabilityNotificationUrl(product: Pick<AllegroProduct, "id" | "name">): string {
  return "https://wa.me/48512077770?text=" + encodeURIComponent(`Dzień dobry, proszę o powiadomienie mnie, gdy produkt „${product.name}” (nr oferty ${product.id}) będzie ponownie dostępny.`);
}
