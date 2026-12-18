// Shared server helpers for Cloudflare Pages Functions.

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

export const fail = (message, status = 400) => json({ error: message }, status);

// Read the catalogue and settings from the deployed static files, so the server
// always prices orders from the same files the shop shows.
export async function loadStore(env, request) {
  const base = new URL(request.url).origin;
  const get = path => env.ASSETS.fetch(new Request(base + path)).then(r => {
    if (!r.ok) throw new Error("Could not load " + path);
    return r.json();
  });
  const [products, config] = await Promise.all([get("/data/products.json"), get("/data/config.json")]);
  return { products, config };
}

// Price an order on the server. Never trust prices sent by the browser.
export function priceOrder(items, products, config, method) {
  if (!Array.isArray(items) || !items.length) throw new Error("Your cart is empty.");
  if (items.length > 30) throw new Error("Too many items in one order.");
  const lines = items.map(i => {
    const p = products.find(x => x.id === i.id);
    const qty = Math.floor(Number(i.qty));
    if (!p) throw new Error("A product in your cart is no longer available. Please refresh your cart.");
    if (!(qty >= 1 && qty <= 10)) throw new Error("Invalid quantity for " + p.name + ".");
    if (p.stock < qty) throw new Error(p.stock > 0 ? `Only ${p.stock} of ${p.name} left.` : `${p.name} is sold out.`);
    return { id: p.id, name: p.name, price: p.price, qty, weightGrams: p.weightGrams || 50 };
  });
  const s = config.shipping;
  const subtotal = lines.reduce((t, l) => t + l.price * l.qty, 0);
  const shipping = subtotal >= s.freeAbove ? 0 : s.flatFee;
  if (method === "cod") {
    if (!s.codEnabled) throw new Error("Cash on delivery is not available.");
    if (subtotal + shipping > s.codMaxOrder) throw new Error(`Cash on delivery is available for orders up to ₹${s.codMaxOrder}.`);
  } else if (method !== "prepaid") throw new Error("Choose a payment method.");
  const cod = method === "cod" ? s.codFee : 0;
  const weightGrams = Math.max(s.packageWeightGrams, lines.reduce((t, l) => t + l.weightGrams * l.qty, 0) + 50);
  return { lines, subtotal, shipping, cod, total: subtotal + shipping + cod, weightGrams };
}

export function validateCustomer(c) {
  const errors = {};
  const str = (v, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const out = {
    name: str(c?.name, 80),
    phone: str(c?.phone, 20).replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, ""),
    email: str(c?.email, 120).toLowerCase(),
    address1: str(c?.address1),
    address2: str(c?.address2),
    pincode: str(c?.pincode, 6),
    city: str(c?.city, 60),
    state: str(c?.state, 60),
  };
  if (out.name.length < 2) errors.name = "Enter your full name.";
  if (!/^[6-9]\d{9}$/.test(out.phone)) errors.phone = "Enter a 10-digit mobile number.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) errors.email = "Enter a valid email address.";
  if (out.address1.length < 5) errors.address1 = "Enter your house number and street.";
  if (!/^[1-9]\d{5}$/.test(out.pincode)) errors.pincode = "Enter a 6-digit pincode.";
  if (!out.city) errors.city = "Enter your city.";
  if (!out.state) errors.state = "Enter your state.";
  return { customer: out, errors };
}

export function newOrderId() {
  const d = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(2, 10).replace(/-/g, "");
  const r = crypto.getRandomValues(new Uint8Array(3));
  return "JAS" + d + [...r].map(b => b.toString(36).padStart(2, "0")).join("").slice(0, 4).toUpperCase();
}

export function randomToken() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
}

export async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------- Orders (D1) ----------
export async function getOrder(env, id) {
  const row = await env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(id).first();
  if (!row) return null;
  return { ...row, items: JSON.parse(row.items), customer: JSON.parse(row.customer) };
}

export async function getOrderByRazorpayId(env, rzpOrderId) {
  const row = await env.DB.prepare("SELECT id FROM orders WHERE razorpay_order_id = ?").bind(rzpOrderId).first();
  return row ? getOrder(env, row.id) : null;
}

export function publicOrder(o) {
  return {
    id: o.id, status: o.status, method: o.payment_method, created_at: o.created_at,
    items: o.items, subtotal: o.subtotal, shipping: o.shipping, cod_fee: o.cod_fee, total: o.total,
    name: o.customer.name, city: o.customer.city, pincode: o.customer.pincode,
    awb: o.awb, courier: o.courier,
  };
}
