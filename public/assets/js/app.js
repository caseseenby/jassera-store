// Jassera storefront — shared code (header, footer, cart, product rendering)
const J = (() => {
  const CART_KEY = "jassera_cart_v1";
  const CATEGORIES = {
    traditional: { name: "Traditional", line: "Kundan, meenakari and jhumkas for weddings and festivals" },
    statement: { name: "Statement", line: "Bold pieces that finish an outfit on their own" },
    daily: { name: "Daily wear", line: "Light, easy pieces for every day" },
  };

  let _catalog;
  // Products and settings come from the store server (/api/catalog), which the admin page edits.
  // If the server isn't available (plain file hosting), fall back to the files in /data.
  async function catalog() {
    if (!_catalog) {
      _catalog = fetch("/api/catalog")
        .then(r => { if (!r.ok) throw new Error(); return r.json(); })
        .catch(() => Promise.all([
          fetch("/data/products.json").then(r => r.json()),
          fetch("/data/config.json").then(r => r.json()),
        ]).then(([products, config]) => ({ products, config })));
    }
    return _catalog;
  }
  async function config() { return (await catalog()).config; }
  async function products() { return (await catalog()).products; }
  async function product(id) {
    return (await products()).find(p => p.id === id);
  }

  const rupees = n => "₹" + Number(n).toLocaleString("en-IN");
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- Cart (localStorage) ----------
  function readCart() {
    try { return JSON.parse(localStorage.getItem(CART_KEY)) || []; } catch { return []; }
  }
  function writeCart(items) {
    try { localStorage.setItem(CART_KEY, JSON.stringify(items)); } catch {}
    updateCartCount();
  }
  function addToCart(id, qty = 1) {
    const items = readCart();
    const found = items.find(i => i.id === id);
    if (found) found.qty = Math.min(found.qty + qty, 10);
    else items.push({ id, qty });
    writeCart(items);
  }
  function setQty(id, qty) {
    let items = readCart();
    if (qty <= 0) items = items.filter(i => i.id !== id);
    else items.forEach(i => { if (i.id === id) i.qty = Math.min(qty, 10); });
    writeCart(items);
  }
  function clearCart() { writeCart([]); }
  function cartCount() { return readCart().reduce((n, i) => n + i.qty, 0); }
  function updateCartCount() {
    document.querySelectorAll("[data-cart-count]").forEach(el => (el.textContent = cartCount()));
  }

  // Resolve the cart against the catalogue. The server repeats this check; prices here are for display only.
  async function cartLines() {
    const list = await products();
    return readCart()
      .map(i => ({ ...i, product: list.find(p => p.id === i.id) }))
      .filter(l => l.product && l.product.stock > 0);
  }
  function totals(lines, cfg, method = "prepaid") {
    const subtotal = lines.reduce((s, l) => s + l.product.price * l.qty, 0);
    const shipping = subtotal === 0 || subtotal >= cfg.shipping.freeAbove ? 0 : cfg.shipping.flatFee;
    const cod = method === "cod" ? cfg.shipping.codFee : 0;
    return { subtotal, shipping, cod, total: subtotal + shipping + cod };
  }

  // ---------- UI pieces ----------
  function archHTML(p, cls = "", full = false) {
    const first = p.images && p.images[0];
    // Grids use a small copy; the product page passes full = true.
    const img = !first ? "" : full ? imgSrc(first) : imgThumb(first);
    const initials = p.name.split(" ").slice(0, 2).map(w => w[0]).join("");
    return `<div class="arch cat-${p.category} ${cls}">
      ${img ? `<img src="${esc(img)}" alt="${esc(p.name)}" loading="lazy" decoding="async" width="400" height="500">`
            : `<div class="placeholder" aria-hidden="true">${esc(initials)}</div>`}
      ${p.stock <= 0 ? `<span class="badge">Sold out</span>` : ""}
    </div>`;
  }
  // A photo is either a path string (shipped with the site) or { src, thumb } (uploaded from admin).
  function imgSrc(im) { return typeof im === "string" ? im : im.src; }
  function imgThumb(im) { return typeof im === "string" ? im.replace(/-1\.webp$/, "-thumb.webp") : (im.thumb || im.src); }

  function priceHTML(p) {
    const off = p.mrp > p.price ? Math.round((1 - p.price / p.mrp) * 100) : 0;
    return `<div class="price"><span class="now">${rupees(p.price)}</span>
      ${off ? `<span class="was">${rupees(p.mrp)}</span><span class="off">${off}% off</span>` : ""}</div>`;
  }
  function cardHTML(p) {
    return `<a class="card" href="/product.html?id=${encodeURIComponent(p.id)}">
      ${archHTML(p)}<h3>${esc(p.name)}</h3>${priceHTML(p)}</a>`;
  }

  // ---------- WhatsApp ordering ----------
  function orderRef() {
    const a = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    return "JAS-" + Array.from(crypto.getRandomValues(new Uint8Array(4)), b => a[b % a.length]).join("");
  }
  function whatsappOrderLink(lines, cfg) {
    const t = totals(lines, cfg);
    const origin = location.origin;
    const items = lines.map((l, i) =>
      `${i + 1}. ${l.product.name} × ${l.qty} — ${rupees(l.product.price * l.qty)}\n   ${origin}/product.html?id=${l.product.id}`).join("\n");
    const text = `Hi ${cfg.brand}! I'd like to order:\n\n${items}\n\n` +
      `Subtotal: ${rupees(t.subtotal)}\nShipping: ${t.shipping ? rupees(t.shipping) : "Free"}\nTotal: ${rupees(t.total)}\n` +
      `Order ref: ${orderRef()}\n\nName:\nAddress with pincode:`;
    return `https://wa.me/${cfg.contact.whatsapp}?text=${encodeURIComponent(text)}`;
  }

  function toast(msg, link) {
    let t = document.querySelector(".toast");
    if (!t) { t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    t.innerHTML = `<span>${esc(msg)}</span>${link ? `<a href="${link.href}">${esc(link.text)}</a>` : ""}`;
    t.classList.add("show");
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.remove("show"), 3500);
  }

  async function chrome() {
    const cfg = await config();
    const here = location.pathname;
    const cur = path => (here === path ? ' aria-current="page"' : "");
    const header = document.querySelector("[data-header]");
    if (header) header.outerHTML = `
      <div class="announce">${cfg.shipping.flatFee ? "Free shipping above " + rupees(cfg.shipping.freeAbove) : "Free shipping on all orders"} · Order on WhatsApp</div>
      <header class="site-header"><div class="wrap">
        <a class="logo" href="/">${esc(cfg.brand)}</a>
        <nav class="nav" aria-label="Main">
          <a href="/shop.html"${cur("/shop.html")}>Shop all</a>
          <a href="/shop.html?c=traditional">Traditional</a>
          <a href="/shop.html?c=statement">Statement</a>
          <a href="/shop.html?c=daily">Daily wear</a>
        </nav>
        <a class="cart-link" href="/cart.html" aria-label="Cart">Cart <span class="cart-count" data-cart-count>0</span></a>
      </div></header>
      <nav class="mobile-nav" aria-label="Collections">
        <a href="/shop.html">Shop all</a><a href="/shop.html?c=traditional">Traditional</a>
        <a href="/shop.html?c=statement">Statement</a><a href="/shop.html?c=daily">Daily wear</a>
      </nav>`;
    const footer = document.querySelector("[data-footer]");
    if (footer) footer.outerHTML = `
      <footer class="site-footer"><div class="wrap">
        <div class="cols">
          <div><a class="logo" href="/">${esc(cfg.brand)}</a>
            <p style="margin-top:.75rem">Handcrafted statement jewellery, traditional pieces with a modern touch, and easy everyday pairs.</p>
            <p>${esc(cfg.contact.email)}<br>${esc(cfg.contact.phone)}<br>Open ${esc(cfg.contact.hours)}</p></div>
          <div><h3>Shop</h3><ul>
            <li><a href="/shop.html?c=traditional">Traditional</a></li>
            <li><a href="/shop.html?c=statement">Statement</a></li>
            <li><a href="/shop.html?c=daily">Daily wear</a></li>
            <li><a href="https://instagram.com/${esc(cfg.contact.instagram)}" rel="noopener">Instagram</a></li></ul></div>
          <div><h3>Help</h3><ul>
            <li><a href="/policies/shipping.html">Shipping</a></li>
            <li><a href="/policies/returns.html">Returns and refunds</a></li>
            <li><a href="/policies/contact.html">Contact us</a></li>
            <li><a href="/policies/terms.html">Terms</a></li>
            <li><a href="/policies/privacy.html">Privacy</a></li></ul></div>
        </div>
        <p class="fine">© ${new Date().getFullYear()} ${esc(cfg.brand)}. Orders and payments on WhatsApp and UPI.</p>
      </div></footer>
      ${/\/(cart|checkout)/.test(here) ? "" : `<a class="wa" href="https://wa.me/${esc(cfg.contact.whatsapp)}" aria-label="Chat with us on WhatsApp" rel="noopener">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.3.8 3.2.7.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.2-.2-.5-.3Z"/></svg></a>`}`;
    updateCartCount();
  }

  return { CATEGORIES, config, products, product, rupees, esc, readCart, addToCart, setQty, clearCart, cartLines, totals, archHTML, priceHTML, cardHTML, toast, chrome, updateCartCount, whatsappOrderLink, imgSrc, imgThumb };
})();

document.addEventListener("DOMContentLoaded", () => J.chrome());
