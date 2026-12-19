// Jassera store server (Cloudflare Worker).
// - Serves the website from /public
// - GET  /api/catalog            products + settings for the shop
// - GET  /img/<key>              photos uploaded from the admin page
// - /api/admin/*                 password-protected editing (admin.html)
// Data lives in the KV namespace bound as STORE:
//   "catalog"      -> { products, config, updatedAt }
//   "img:<key>"    -> photo bytes (metadata: { type })

const SESSION_HOURS = 12;
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;
const CATEGORIES = ["traditional", "statement", "daily"];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path === "/api/catalog" && request.method === "GET") return publicCatalog(request, env);
      if (path.startsWith("/img/") && request.method === "GET") return serveImage(request, env, ctx, path.slice(5));
      if (path.startsWith("/api/admin/")) return admin(request, env, path.slice("/api/admin/".length));
      if (path.startsWith("/api/")) return json({ error: "Not found" }, 404);
    } catch (e) {
      console.error(e && e.stack || e);
      return json({ error: "Something went wrong. Please try again." }, 500);
    }
    return env.ASSETS.fetch(request);
  },
};

// ---------------- helpers ----------------
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

async function loadCatalog(request, env) {
  const origin = new URL(request.url).origin;
  const get = p => env.ASSETS.fetch(new Request(origin + p)).then(r => r.json());
  const saved = env.STORE ? await env.STORE.get("catalog", "json") : null;
  if (!saved) {
    // First run: start from the files shipped with the site.
    const [products, config] = await Promise.all([get("/data/products.json"), get("/data/config.json")]);
    return { products, config, deleted: [], updatedAt: null };
  }
  // Products added to /data/products.json in the code (e.g. by a developer) still appear
  // after the owner starts using /admin. Her edits win for existing products, and anything
  // she deleted stays deleted.
  const shipped = await get("/data/products.json").catch(() => []);
  const known = new Set([...saved.products.map(p => p.id), ...(saved.deleted || [])]);
  const added = shipped.filter(p => !known.has(p.id));
  return { ...saved, deleted: saved.deleted || [], products: [...added, ...saved.products] };
}

async function publicCatalog(request, env) {
  const c = await loadCatalog(request, env);
  return json({ products: c.products, config: c.config }); // no-store: edits show up immediately
}

async function serveImage(request, env, ctx, key) {
  if (!/^[a-z0-9-]{8,64}\.(webp|jpg|png)$/.test(key)) return new Response("Not found", { status: 404 });
  if (!env.STORE) return new Response("Not found", { status: 404 });
  const cache = caches.default;
  const hit = await cache.match(request);
  if (hit) return hit;
  const { value, metadata } = await env.STORE.getWithMetadata("img:" + key, "arrayBuffer");
  if (!value) return new Response("Not found", { status: 404 });
  const res = new Response(value, {
    headers: {
      "content-type": (metadata && metadata.type) || "image/webp",
      "cache-control": "public, max-age=31536000, immutable",
    },
  });
  ctx.waitUntil(cache.put(request, res.clone()));
  return res;
}

// ---------------- auth ----------------
const enc = new TextEncoder();
async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function makeSession(env) {
  const exp = Date.now() + SESSION_HOURS * 3600e3;
  return exp + "." + (await hmac(env.ADMIN_PASSWORD + "|session", String(exp)));
}
async function validSession(request, env) {
  const m = (request.headers.get("cookie") || "").match(/(?:^|;\s*)jassera_admin=([0-9]+\.[0-9a-f]{64})/);
  if (!m) return false;
  const [exp, sig] = m[1].split(".");
  if (Number(exp) < Date.now()) return false;
  return safeEqual(sig, await hmac(env.ADMIN_PASSWORD + "|session", exp));
}
const cookie = (value, maxAge) =>
  `jassera_admin=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

// ---------------- admin API ----------------
async function admin(request, env, route) {
  if (!env.STORE) {
    return json({ error: "The admin page isn't switched on yet. It needs a KV namespace bound as STORE (see README)." }, 503);
  }
  if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 8) {
    return json({ error: "Admin password is not set up yet. Add the ADMIN_PASSWORD secret in Cloudflare." }, 503);
  }
  const method = request.method;
  // Writes must come from our own admin page (blocks cross-site requests).
  if (method !== "GET" && request.headers.get("x-jassera-admin") !== "1") return json({ error: "Forbidden" }, 403);

  if (route === "login" && method === "POST") {
    const { password } = await request.json().catch(() => ({}));
    await new Promise(r => setTimeout(r, 400)); // slow down guessing
    const ok = typeof password === "string" &&
      safeEqual(await hmac("cmp", password), await hmac("cmp", env.ADMIN_PASSWORD));
    if (!ok) return json({ error: "Wrong password." }, 401);
    return json({ ok: true }, 200, { "set-cookie": cookie(await makeSession(env), SESSION_HOURS * 3600) });
  }
  if (route === "logout" && method === "POST") return json({ ok: true }, 200, { "set-cookie": cookie("", 0) });

  if (!(await validSession(request, env))) return json({ error: "Please log in again." }, 401);

  if (route === "catalog" && method === "GET") return json(await loadCatalog(request, env));

  if (route === "catalog" && method === "PUT") {
    const body = await request.json().catch(() => null);
    const checked = validateCatalog(body);
    if (checked.error) return json({ error: checked.error }, 400);
    const current = await loadCatalog(request, env);
    const keep = new Set(checked.catalog.products.map(p => p.id));
    const deleted = [...new Set([...(current.deleted || []), ...current.products.map(p => p.id).filter(id => !keep.has(id))])];
    const data = { ...checked.catalog, deleted, updatedAt: new Date().toISOString() };
    await env.STORE.put("catalog", JSON.stringify(data));
    return json({ ok: true, updatedAt: data.updatedAt });
  }

  if (route === "image" && method === "POST") {
    const type = (request.headers.get("content-type") || "").split(";")[0];
    const ext = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" }[type];
    if (!ext) return json({ error: "Please upload a JPG, PNG or WebP photo." }, 400);
    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength) return json({ error: "The photo was empty." }, 400);
    if (bytes.byteLength > MAX_IMAGE_BYTES) return json({ error: "That photo is too large." }, 413);
    const id = [...crypto.getRandomValues(new Uint8Array(10))].map(b => b.toString(16).padStart(2, "0")).join("");
    const key = `${id}.${ext}`;
    await env.STORE.put("img:" + key, bytes, { metadata: { type } });
    return json({ url: "/img/" + key });
  }

  return json({ error: "Not found" }, 404);
}

function validateCatalog(body) {
  if (!body || !Array.isArray(body.products) || typeof body.config !== "object") return { error: "Invalid data." };
  if (body.products.length > 500) return { error: "Too many products." };
  const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const int = v => Math.max(0, Math.round(Number(v) || 0));
  const list = (v, max) => (Array.isArray(v) ? v.map(x => str(x, 200)).filter(Boolean).slice(0, max) : []);
  const img = v => {
    if (typeof v === "string") return /^\/(assets|img)\//.test(v) ? v : null;
    if (v && typeof v.src === "string" && /^\/(assets|img)\//.test(v.src))
      return { src: v.src, thumb: typeof v.thumb === "string" && /^\/(assets|img)\//.test(v.thumb) ? v.thumb : v.src };
    return null;
  };
  const ids = new Set();
  const products = [];
  for (const p of body.products) {
    const id = str(p.id, 80).toLowerCase();
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) return { error: `"${str(p.name, 60) || "A product"}" has an invalid link name.` };
    if (ids.has(id)) return { error: `Two products share the link name "${id}".` };
    ids.add(id);
    const name = str(p.name, 120);
    if (!name) return { error: "Every product needs a name." };
    if (!CATEGORIES.includes(p.category)) return { error: `Choose a collection for "${name}".` };
    const price = int(p.price);
    if (!price) return { error: `Enter a price for "${name}".` };
    products.push({
      id, name, category: p.category, price,
      mrp: Math.max(price, int(p.mrp)), stock: int(p.stock), weightGrams: int(p.weightGrams) || 30,
      images: (Array.isArray(p.images) ? p.images : []).map(img).filter(Boolean).slice(0, 8),
      description: str(p.description, 2000), styling: str(p.styling, 600),
      details: list(p.details, 15), care: list(p.care, 10),
    });
  }
  const c = body.config;
  const s = c.shipping || {};
  const k = c.contact || {};
  const config = {
    ...c,
    brand: str(c.brand, 60) || "Jassera",
    shipping: { ...s, flatFee: int(s.flatFee), freeAbove: int(s.freeAbove) },
    contact: {
      ...k,
      phone: str(k.phone, 30), whatsapp: str(k.whatsapp, 15).replace(/\D/g, ""),
      email: str(k.email, 120), instagram: str(k.instagram, 60).replace(/^@/, ""), hours: str(k.hours, 60),
    },
  };
  if (!/^\d{11,13}$/.test(config.contact.whatsapp)) return { error: "WhatsApp number must include country code, e.g. 918104228581." };
  return { catalog: { products, config } };
}
