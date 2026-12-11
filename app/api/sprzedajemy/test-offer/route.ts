import { NextResponse } from "next/server";

// Superseded by the protected, per-product draft creation interface.
export async function POST() {
  return NextResponse.json({error:"Use the protected Sprzedajemy drafts interface."},{status:410,headers:{"Cache-Control":"no-store"}});
}
