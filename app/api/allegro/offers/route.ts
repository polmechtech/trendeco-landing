import { Redis } from "@upstash/redis";
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import unavailableSnapshot from "@/data/temporarily-unavailable-offers.json";
import { isTemporarilyUnavailable, classifyProduct, mapAllegroOffers, type AllegroProduct, type GpsrParty, type ProductGpsr } from "@/lib/allegro";

const redis = Redis.fromEnv();

const REFRESH_TOKEN_KEY = "allegro:refresh_token";
const ACCESS_TOKEN_KEY = "allegro:access_token";
const ACCESS_TOKEN_TTL_KEY = "allegro:access_token_ttl";
const LOCK_KEY = "allegro:refresh_lock";
const OFFERS_CACHE_KEY = "allegro:offers_cache:v7";
const OFFERS_CACHE_SECONDS = 60 * 60;
const TRANSLATION_CACHE_SECONDS = 60 * 60;
const SUPPORTED_TRANSLATION_LANGUAGES = new Set(["cs-CZ", "sk-SK", "hu-HU"]);
const API_RATE_WINDOW_SECONDS = 60;
const API_RATE_LIMIT = 90;

async function isRateLimited(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || request.headers.get("x-real-ip")?.trim();
  if (!ip) return false;
  const key = `allegro:api_rate:${encodeURIComponent(ip)}`;
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, API_RATE_WINDOW_SECONDS);
  return count > API_RATE_LIMIT;
}

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getRefreshToken() {
  const tokenFromRedis = await redis.get<string>(REFRESH_TOKEN_KEY);
  return tokenFromRedis || process.env.ALLEGRO_REFRESH_TOKEN;
}

async function saveRefreshToken(token: string) {
  await redis.set(REFRESH_TOKEN_KEY, token);
}

async function acquireLock() {
  const result = await redis.set(LOCK_KEY, crypto.randomUUID(), {
    nx: true,
    ex: 30,
  });

  return result === "OK";
}

async function releaseLock() {
  await redis.del(LOCK_KEY);
}

async function getCachedAccessToken() {
  const [token, validUntil] = await Promise.all([
    redis.get<string>(ACCESS_TOKEN_KEY),
    redis.get<number>(ACCESS_TOKEN_TTL_KEY),
  ]);

  if (!token || !validUntil || Date.now() >= validUntil - 60_000) return null;
  return token;
}

async function getAccessToken() {
  const cachedToken = await getCachedAccessToken();
  if (cachedToken) return cachedToken;

  const clientId = process.env.ALLEGRO_CLIENT_ID;
  const clientSecret = process.env.ALLEGRO_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error("Brakuje ALLEGRO_CLIENT_ID albo ALLEGRO_CLIENT_SECRET");
  }

  let hasLock = await acquireLock();

  for (let i = 0; i < 10 && !hasLock; i++) {
    await sleep(500);

    const tokenAfterWait = await getCachedAccessToken();
    if (tokenAfterWait) return tokenAfterWait;

    hasLock = await acquireLock();
  }

  if (!hasLock) {
    throw new Error("Nie udało się uzyskać blokady Redis dla tokenu");
  }

  try {
    const secondCachedCheck = await getCachedAccessToken();
    if (secondCachedCheck) return secondCachedCheck;

    const refreshToken = await getRefreshToken();

    if (!refreshToken) {
      throw new Error("Brakuje refresh tokenu Allegro. Wymagana jest ponowna autoryzacja.");
    }

    const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");

    const tokenResponse = await fetch("https://allegro.pl/auth/oauth/token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${basicAuth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }),
      cache: "no-store",
    });

    const tokenData = await tokenResponse.json().catch(() => null);

    if (!tokenResponse.ok) {
      const description = tokenData?.error_description ?? tokenData?.error ?? "Błąd autoryzacji Allegro";
      throw new Error(`${description}. Wymagana jest ponowna autoryzacja konta Allegro.`);
    }

    if (!tokenData?.access_token) {
      throw new Error("Brak access_token w odpowiedzi Allegro");
    }

    if (tokenData.refresh_token) {
      await saveRefreshToken(tokenData.refresh_token);
    }

    const expiresIn = Number(tokenData.expires_in ?? 3600);
    const validUntil = Date.now() + expiresIn * 1000;

    await Promise.all([
      redis.set(ACCESS_TOKEN_KEY, tokenData.access_token, { ex: Math.max(60, expiresIn) }),
      redis.set(ACCESS_TOKEN_TTL_KEY, validUntil, { ex: Math.max(60, expiresIn) }),
    ]);

    return tokenData.access_token as string;
  } finally {
    await releaseLock();
  }
}

async function fetchAllActiveOffers(accessToken: string) {
  const allOffers: any[] = [];
  const limit = 100;

  for (let offset = 0; ; offset += limit) {
    const url = new URL("https://api.allegro.pl/sale/offers");
    url.searchParams.set("publication.status", "ACTIVE");
    url.searchParams.set("limit", String(limit));
    url.searchParams.set("offset", String(offset));

    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.allegro.public.v1+json",
      },
      cache: "no-store",
    });

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(body?.errors?.[0]?.message ?? `Allegro offers error ${response.status}`);
    }

    const batch = Array.isArray(body?.offers) ? body.offers : [];
    allOffers.push(...batch);

    if (batch.length < limit) break;
  }

  return { offers: allOffers };
}

const allegroHeaders = (accessToken: string) => ({
  Authorization: `Bearer ${accessToken}`,
  Accept: "application/vnd.allegro.public.v1+json",
});

async function fetchAllegroJson(accessToken: string, path: string) {
  const response = await fetch(`https://api.allegro.pl${path}`, {
    headers: allegroHeaders(accessToken),
    cache: "no-store",
  });
  if (!response.ok) return null;
  return response.json().catch(() => null);
}

function partyFromRecord(record: any, dataKey: "producerData" | "personalData"): GpsrParty | undefined {
  const data = record?.[dataKey];
  const name = data?.tradeName ?? data?.name ?? record?.name;
  if (!name) return undefined;
  return {
    name: String(name),
    address: data?.address ?? undefined,
    contact: data?.contact ?? undefined,
  };
}

function findReferencedRecord(reference: any, records: any[]) {
  if (!reference) return null;
  return records.find((record) =>
    (reference.id && record?.id === reference.id) ||
    (reference.name && record?.name === reference.name)
  ) ?? null;
}

function descriptionToText(description: any) {
  const sections = Array.isArray(description?.sections) ? description.sections : [];
  return sections.flatMap((section: any) => Array.isArray(section?.items) ? section.items : [])
    .filter((item: any) => item?.type === "TEXT" && typeof item?.content === "string")
    .map((item: any) => item.content
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n\n")
      .replace(/<\/li>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, "\"")
      .replace(/&#39;/g, "'")
      .trim())
    .filter(Boolean)
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n");
}

function normalizeParameters(offer: any) {
  const offerParameters = Array.isArray(offer?.parameters) ? offer.parameters : [];
  const productParameters = Array.isArray(offer?.productSet)
    ? offer.productSet.flatMap((item: any) => Array.isArray(item?.product?.parameters) ? item.product.parameters : [])
    : [];
  const byKey = new Map<string, any>();
  for (const parameter of [...productParameters, ...offerParameters]) {
    const key = String(parameter?.id ?? parameter?.name ?? JSON.stringify(parameter));
    byKey.set(key, {
      id: parameter?.id ? String(parameter.id) : undefined,
      name: parameter?.name ? String(parameter.name) : undefined,
      values: Array.isArray(parameter?.values) ? parameter.values.map(String) : undefined,
      valuesIds: Array.isArray(parameter?.valuesIds) ? parameter.valuesIds.map(String) : undefined,
      rangeValue: parameter?.rangeValue ?? undefined,
    });
  }
  return [...byKey.values()];
}

function findGtin(parameters: ReturnType<typeof normalizeParameters>) {
  const gtin = parameters.find((parameter) => /(^|\s)(ean|gtin|isbn)(\s|$|\()/i.test(parameter.name ?? ""));
  return gtin?.values?.find(Boolean);
}

async function enrichProductsWithGpsr(accessToken: string, products: AllegroProduct[]) {
  const [producerResponse, personResponse] = await Promise.all([
    fetchAllegroJson(accessToken, "/sale/responsible-producers?limit=1000"),
    fetchAllegroJson(accessToken, "/sale/responsible-persons?limit=1000"),
  ]);
  const producers = Array.isArray(producerResponse?.responsibleProducers) ? producerResponse.responsibleProducers : [];
  const persons = Array.isArray(personResponse?.responsiblePersons) ? personResponse.responsiblePersons : [];
  const concurrency = 6;

  for (let i = 0; i < products.length; i += concurrency) {
    const batch = products.slice(i, i + concurrency);
    await Promise.all(batch.map(async (product) => {
      const offer = await fetchAllegroJson(accessToken, `/sale/product-offers/${encodeURIComponent(product.id)}`);
      const item = Array.isArray(offer?.productSet) ? offer.productSet[0] : null;
      if (!item) return;
      const description = descriptionToText(offer?.description);
      if (description) product.description = description;
      product.descriptionSections = offer?.description?.sections ?? [];
      product.parameters = normalizeParameters(offer);
      product.gtin = findGtin(product.parameters);
      product.sku = offer?.external?.id ? String(offer.external.id) : product.sku;
      const images = Array.isArray(offer?.images) ? offer.images : [];
      product.images = images
        .map((image: any, index: number) => ({
          url: String(typeof image === "string" ? image : image?.url ?? ""),
          order: index + 1,
        }))
        .filter((image: { url: string }) => Boolean(image.url));
      if (!product.images.length && product.image) product.images = [{ url: product.image, order: 1 }];
      product.image = product.images[0]?.url ?? product.image;

      const producerRecord = findReferencedRecord(item.responsibleProducer, producers);
      const personRecord = findReferencedRecord(item.responsiblePerson, persons);
      const safety = item.safetyInformation;
      const attachmentRefs = Array.isArray(safety?.attachments) ? safety.attachments : [];
      const attachments = await Promise.all(attachmentRefs.map(async (attachment: any) => {
        const id = String(attachment?.id ?? "");
        if (!id) return null;
        const details = await fetchAllegroJson(accessToken, `/sale/offer-attachments/${encodeURIComponent(id)}`);
        return { id, name: details?.file?.name, url: details?.file?.url };
      }));

      const gpsr: ProductGpsr = {
        manufacturer: partyFromRecord(producerRecord, "producerData"),
        responsiblePerson: partyFromRecord(personRecord, "personalData"),
        safetyInformation: safety ? {
          type: String(safety.type ?? ""),
          description: typeof safety.description === "string" ? safety.description : undefined,
          attachments: attachments.filter(Boolean) as NonNullable<(typeof attachments)[number]>[],
        } : undefined,
      };
      if (gpsr.manufacturer || gpsr.responsiblePerson || gpsr.safetyInformation) product.gpsr = gpsr;
    }));
  }
  return products;
}

function applyCurrentCategories(products: AllegroProduct[]): AllegroProduct[] {
  const missing = (unavailableSnapshot as unknown as AllegroProduct[]).filter(
    (product) => isTemporarilyUnavailable(product.id) && !products.some((current) => current.id === product.id)
  );
  return [...products, ...missing].map((product) => ({
    ...product,
    stock: isTemporarilyUnavailable(product.id) ? 0 : product.stock,
    category: classifyProduct(product.name, product.id),
  }));
}

async function loadProducts(): Promise<AllegroProduct[]> {
  const cached = await redis.get<AllegroProduct[]>(OFFERS_CACHE_KEY);
  if (cached) return applyCurrentCategories(cached);

  const accessToken = await getAccessToken();
  const offersData = await fetchAllActiveOffers(accessToken);
  const products = await enrichProductsWithGpsr(accessToken, mapAllegroOffers(offersData));

  await redis.set(OFFERS_CACHE_KEY, products, { ex: OFFERS_CACHE_SECONDS });
  return applyCurrentCategories(products);
}

async function fetchTranslatedTitle(accessToken: string, offerId: string, language: string): Promise<string | null> {
  const url = new URL(`https://api.allegro.pl/sale/offers/${encodeURIComponent(offerId)}/translations`);
  url.searchParams.set("language", language);

  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/vnd.allegro.public.v1+json",
      "Accept-Language": language,
    },
    cache: "no-store",
  });

  if (!response.ok) return null;
  const body = await response.json().catch(() => null);
  const translations = Array.isArray(body?.translations) ? body.translations : [];
  const item = translations.find((translation: any) => translation?.language === language) ?? translations[0];
  const title = item?.title?.translation;
  return typeof title === "string" && title.trim() ? title.trim() : null;
}

async function loadTranslatedTitles(products: AllegroProduct[], language: string): Promise<Record<string, string>> {
  const cacheKey = `allegro:offer_titles:${language}:v1`;
  const cached = await redis.get<Record<string, string>>(cacheKey).catch(() => null);
  if (cached) return cached;

  const accessToken = await getAccessToken();
  const titles: Record<string, string> = {};
  const concurrency = 6;

  for (let i = 0; i < products.length; i += concurrency) {
    const batch = products.slice(i, i + concurrency);
    const results = await Promise.all(batch.map(async (product) => ({
      id: product.id,
      title: await fetchTranslatedTitle(accessToken, product.id, language),
    })));
    for (const result of results) {
      if (result.title) titles[result.id] = result.title;
    }
  }

  await redis.set(cacheKey, titles, { ex: TRANSLATION_CACHE_SECONDS });
  return titles;
}

export async function GET(request: Request) {
  // Private, uncached prices directly from Allegro; used only by the price sync.
  if (new URL(request.url).searchParams.get("price-sync") === "1") {
    const expected = process.env.CRON_SECRET;
    const supplied = request.headers.get("authorization") ?? "";
    const a = Buffer.from(supplied), b = Buffer.from("Bearer " + (expected ?? ""));
    if (!expected || a.length !== b.length || !timingSafeEqual(a,b)) {
      return NextResponse.json({error:"Unauthorized"},{status:401,headers:{"Cache-Control":"no-store"}});
    }
    try {
      const token = await getAccessToken();
      const data = await fetchAllActiveOffers(token);
      const products = mapAllegroOffers(data).map(p=>({id:p.id,price:p.price,currency:p.currency,name:p.name}));
      return NextResponse.json({source:"Allegro",fetchedAt:new Date().toISOString(),products},{headers:{"Cache-Control":"no-store"}});
    } catch {
      return NextResponse.json({error:"Fresh Allegro prices unavailable"},{status:503,headers:{"Cache-Control":"no-store"}});
    }
  }
  if (await isRateLimited(request)) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(API_RATE_WINDOW_SECONDS), "Cache-Control": "no-store" } }
    );
  }

  // POLMECH uses the hourly enriched catalog for descriptions, but reads
  // price and stock from the lightweight active-offers list independently.
  if (new URL(request.url).searchParams.get("catalog") === "polmech-live-v1") {
    try {
      const ids = new Set(["19044041381", "18878600668", "18690927460", "18690919967"]);
      const products = (await loadProducts()).filter((p) => ids.has(p.id));
      const token = await getAccessToken();
      const live = applyCurrentCategories(mapAllegroOffers(await fetchAllActiveOffers(token)));
      const byId = new Map(live.filter((p) => ids.has(p.id)).map((p) => [p.id, p]));
      const merged = products.map((p) => {
        const current = byId.get(p.id);
        return current ? { ...p, price: current.price, currency: current.currency, stock: current.stock } : { ...p, stock: 0 };
      });
      return NextResponse.json(merged, { headers: { "Cache-Control": "no-store" } });
    } catch {
      return NextResponse.json({ error: "POLMECH live prices unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
    }
  }

  try {
    const products = await loadProducts();
    const language = new URL(request.url).searchParams.get("language");

    if (!language || !SUPPORTED_TRANSLATION_LANGUAGES.has(language)) {
      return NextResponse.json(products, {
        headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" },
      });
    }

    const translatedTitles = await loadTranslatedTitles(products, language);
    const localizedProducts = products.map((product) => ({
      ...product,
      name: translatedTitles[product.id] ?? product.name,
    }));

    return NextResponse.json(localizedProducts, {
      headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" },
    });
  } catch (error) {
    const cached = await redis.get<AllegroProduct[]>(OFFERS_CACHE_KEY).catch(() => null);

    if (cached) {
      return NextResponse.json(applyCurrentCategories(cached), {
        headers: {
          "X-Allegro-Cache": "stale",
          "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
        },
      });
    }

    return NextResponse.json(
      {
        error: "Allegro synchronization failed",
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 503 }
    );
  }
}
