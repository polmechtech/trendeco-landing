import { NextResponse } from "next/server";

const API_BASE = "https://sprzedajemy.pl/webapi/v1";

function getToken() {
  const token = process.env.SPRZEDAJEMY_API_TOKEN?.trim();
  if (!token) throw new Error("Brakuje SPRZEDAJEMY_API_TOKEN");
  return token;
}

async function sprzedajemy(path: string) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      Authorization: `Bearer ${getToken()}`,
      Accept: "application/json",
    },
    cache: "no-store",
  });

  const text = await response.text();
  let body: unknown = text;
  try { body = text ? JSON.parse(text) : null; } catch {}

  return { ok: response.ok, status: response.status, body };
}

export async function GET(request: Request) {
  try {
    const api = await sprzedajemy("/");
    if (new URL(request.url).searchParams.get("diagnose") === "1") {
      const probes = [
        ["known_external", "/offer-details?external_id=trendeco_18550962217"],
        ["known_offer", "/offer-details?offer_id=73973330"],
        ["candidate_external", "/offer-details?external_id=trendeco_19196688670"],
        ["known_external_camel", "/offer-details?externalId=trendeco_18550962217"],
        ["known_offer_camel", "/offer-details?offerId=73973330"]
      ];
      const diagnostics = await Promise.all(probes.map(async ([name,path]) => {
        const result = await sprzedajemy(path);
        const b = result.body as Record<string,unknown> | null;
        const raw = JSON.stringify(b ?? {});
        return {name,http:result.status,hasOfferId:!!b?.offerId,
          matchesExpectedKnownOffer:String(b?.offerId??"")==="73973330",
          classification:result.ok?"success":/not found|does not exist|nie istnieje|nie znaleziono/i.test(raw)?"not_found":/unauthoriz|forbidden|access denied|brak uprawnie|autoryzac/i.test(raw)?"authorization":/required|missing|invalid parameter|wymagany/i.test(raw)?"parameter": "unclassified"};
      }));
      return NextResponse.json({apiOk:api.ok,diagnostics},{headers:{"Cache-Control":"no-store","X-Robots-Tag":"noindex, nofollow"}});
    }
    return NextResponse.json(
      {
        configured: true,
        apiOk: api.ok,
        apiStatus: api.status,
        // Do not expose upstream account or credential metadata in a public response.
      },
      { status: api.ok ? 200 : 502, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return NextResponse.json(
      {
        configured: false,
        error: error instanceof Error ? error.message : String(error),
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
