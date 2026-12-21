"use client";
import {useState,type FormEvent} from "react";
import {endpoint,summary,type Review} from "../lib/productReviews";

export default function ProductReviews({site,sku,items}:{site:string;sku:string;items:Review[]|null}) {
  const [busy,setBusy]=useState(false);
  const [sent,setSent]=useState(false);
  const [error,setError]=useState("");
  const [stars,setStars]=useState(0);
  const avg=summary(items??[]).aggregateRating;
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if(busy) return;
    const data=new FormData(e.currentTarget);
    setBusy(true);setError("");
    try {
      const res=await fetch(endpoint,{method:"POST",credentials:"omit",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({site,sku,path:location.pathname,name:data.get("name"),body:data.get("body"),rating:stars}),
        signal:AbortSignal.timeout(12000)});
      if(res.status===201) setSent(true);
      else if(res.status===429) setError("Limit zgłoszeń. Spróbuj ponownie później.");
      else if(res.status===400) setError("Sprawdź podpis, ocenę i treść. Nie podawaj adresu e-mail ani linków.");
      else throw Error();
    } catch {setError("Nie udało się potwierdzić zapisu. Spróbuj ponownie później.");}
    finally {setBusy(false);}
  }
  return <section id="opinie" className="mx-auto mt-8 max-w-5xl rounded-3xl bg-white p-6 text-zinc-950 shadow-sm md:p-10">
    <h2 className="text-2xl font-black">Opinie klientów</h2>
    <p className="mt-2">{avg ? <strong><span className="text-amber-700">★</span> {avg.ratingValue.toLocaleString("pl-PL")} / 5 · Liczba opinii: {avg.reviewCount}</strong> :
      items ? "Ten produkt nie ma jeszcze opinii." : "Chwilowo nie można wczytać opinii."}</p>
    <p className="my-3 text-sm text-zinc-600">Nie weryfikujemy zakupu. Sprawdzamy zgodność opinii z tematem, usuwamy spam i dane kontaktowe. Ocena nie wpływa na publikację.</p>
    {items?.map(r=><article key={r.id} className="border-t border-zinc-200 py-4 [overflow-wrap:anywhere]">
      <strong>{r.name}</strong> · <time dateTime={r.date}>{r.date}</time>
      <div className="text-amber-700">{"★".repeat(r.rating)}{"☆".repeat(5-r.rating)} {r.rating}/5</div>
      <p className="whitespace-pre-wrap">{r.body}</p></article>)}
    {sent ? <p role="status" className="font-bold text-green-800">Dziękujemy! Opinia czeka na sprawdzenie.</p> :
    <details className="mt-5">
      <summary className="w-fit cursor-pointer rounded-full bg-zinc-900 px-5 py-3 font-bold text-white">Dodaj opinię</summary>
      <form className="mt-5 grid max-w-xl gap-4" onSubmit={submit}>
        <fieldset><legend className="font-bold">Twoja ocena</legend>
          {[1,2,3,4,5].map(n=><label key={n} className="inline-block cursor-pointer">
            <input type="radio" name="rating" required value={n} aria-label={n+" / 5"} checked={stars===n} onChange={()=>setStars(n)} className="peer sr-only"/>
            <span className={"inline-block p-1 text-4xl peer-focus-visible:outline "+(stars>=n?"text-amber-700":"text-zinc-500")}>{stars>=n?"★":"☆"}</span>
          </label>)}</fieldset>
        <label>Imię lub pseudonim<input className="mt-1 block w-full rounded-xl border p-3" name="name" required minLength={2} maxLength={50}/></label>
        <label>Twoja opinia (10–1500 znaków)<textarea className="mt-1 block w-full rounded-xl border p-3" name="body" required minLength={10} maxLength={1500} rows={4}/></label>
        <label className="text-sm"><input required type="checkbox"/> Opisuję własne doświadczenie z produktem i zgadzam się na publikację podpisu, oceny i opinii przez Ekogratis sp. z o.o. na {site}. Nie podaję danych kontaktowych. W sprawie usunięcia opinii skorzystam z <a className="underline" href="/o-nas">kontaktu ze sklepem</a>.</label>
        {error&&<p role="alert" className="text-red-700">{error}</p>}
        <button disabled={busy} className="w-fit rounded-full bg-green-800 px-6 py-3 font-bold text-white">{busy?"Wysyłanie…":"Wyślij opinię"}</button>
      </form>
    </details>}
  </section>;
}
