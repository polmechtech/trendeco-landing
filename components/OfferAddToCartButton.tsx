"use client";

import { availabilityNotificationUrl } from "@/lib/allegro";

type ProductForCart = {
  id: string;
  name: string;
  price: string;
  currency: string;
  image?: string;
  stock: number;
};

type CartItem = { id: string; name: string; price: string; currency: string; image?: string; quantity: number };
const CART_KEY = "trendeco-cart";
const PENDING_ADD_KEY = "trendeco-ga4-pending-add";

export default function OfferAddToCartButton({ product }: { product: ProductForCart }) {
  function addToCart() {
    if (product.stock <= 0) return;
    try {
      const value = Number.parseFloat(String(product.price).replace(",", ".")) || 0;
      localStorage.setItem(PENDING_ADD_KEY, JSON.stringify({
        currency: product.currency || "PLN",
        value,
        items: [{ item_id: product.id, item_name: product.name, price: value, quantity: 1 }],
      }));
      const items = JSON.parse(localStorage.getItem(CART_KEY) || "[]") as CartItem[];
      const existing = items.find((item) => item.id === product.id);
      const next = existing
        ? items.map((item) => item.id === product.id ? { ...item, quantity: item.quantity + 1 } : item)
        : [...items, { id: product.id, name: product.name, price: product.price, currency: product.currency, image: product.image, quantity: 1 }];
      localStorage.setItem(CART_KEY, JSON.stringify(next));
      window.dispatchEvent(new Event("trendeco-cart-updated"));
    } finally {
      window.location.href = "/koszyk";
    }
  }

  if (product.stock <= 0) return <div className="mt-4 grid gap-2 rounded-xl border border-green-200 bg-green-50 p-3 text-center"><a href="tel:+48512077770" className="flex min-h-11 items-center justify-center rounded-xl bg-green-700 px-3 py-2 text-center text-xs font-black text-white sm:text-sm">Zadzwoń: +48 512 077 770</a><a href={availabilityNotificationUrl(product)} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center justify-center rounded-xl border border-green-700 bg-white px-3 py-2 text-center text-xs font-black text-green-900 sm:text-sm">Powiadom mnie o dostępności</a></div>;

  return (
    <button
      type="button"
      disabled={product.stock <= 0}
      onClick={addToCart}
      className="mt-8 block w-full rounded-full bg-green-600 px-6 py-4 text-center text-lg font-black text-white hover:bg-green-500 disabled:cursor-not-allowed disabled:bg-zinc-400"
    >
      {product.stock > 0 ? "Dodaj do koszyka — darmowa dostawa, płatność przy odbiorze" : "Chwilowo niedostępne"}
    </button>
  );
}
