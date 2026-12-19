# Jassera store

Online catalogue for Jassera. Customers browse, add to cart, and tap **Order on WhatsApp**. That opens a ready-made WhatsApp message to the owner with the items, total, an order reference, and space for their name and address. The owner confirms on WhatsApp and takes payment by UPI.

It runs free on Cloudflare Workers. The owner manages products, photos, prices, stock and shipping from the admin page at /admin.

```
src/worker.js            the server: shop data, photo storage, admin login
public/                  the website
  admin.html               the owner's admin page (/admin)
  data/products.json       starting product list (after setup, edit products in /admin)
  data/config.json         starting settings (after setup, edit in /admin > Shop settings)
  assets/img/products/     photos of the first five products
  policies/                shipping, returns, terms, privacy, contact pages
razorpay-later/          parked Razorpay + Shiprocket checkout code (not deployed)
wrangler.toml            Cloudflare settings
```

---

## One-time setup

1. **GitHub:** the code lives in a GitHub repository. Changes are pushed there.
2. **Cloudflare → Workers & Pages → Create → Import a repository** → connect GitHub → pick the repo → keep the default deploy command (`npx wrangler deploy`) → **Deploy**.

From then on, every push to the repo goes live automatically in about a minute.

### Switching on the admin page (optional, later)
1. Cloudflare → **Storage & Databases → KV → Create** a namespace `jassera-store`; copy its ID.
2. In `wrangler.toml`, uncomment the `[[kv_namespaces]]` lines and paste the ID.
3. Cloudflare → Workers & Pages → **jassera-store** → Settings → Variables and Secrets → add Secret `ADMIN_PASSWORD`.

Once the admin page has saved anything, its products and settings win. New products added to `public/data/products.json` in the code still appear, and products deleted in the admin page stay deleted. Settings changes must be made in the admin page.

---

## Admin page (yourdomain/admin)
Log in with the ADMIN_PASSWORD. Everything saved there is live on the shop immediately.
- **Add product:** name, collection, price, optional original price (shown crossed out), stock, photos, description, details, styling, care.
- **Photos:** pick from gallery or camera. They are cropped to 4:5 and shrunk automatically. The first photo is the main one; use *Make main* to change it.
- **Edit / delete:** tap *Edit* on any product. *Delete this product* is at the bottom.
- **Order:** the ↑ ↓ buttons set the order products appear in the shop.
- **Stock 0** shows *Sold out*.
- **Shop settings:** shipping charge, free-shipping amount, WhatsApp number, phone, email, Instagram, hours. The shipping policy page updates itself.

Products and photos are stored in Cloudflare KV (free plan: plenty for a small shop). The files in `public/data/` are only the starting catalogue and a backup the shop falls back to if the server is unavailable.

---

## Everyday use

**A customer orders**: she gets a WhatsApp message like:
```
Hi Jassera! I'd like to order:
1. Noor kundan jhumka × 1 — ₹849
   https://jassera.in/product.html?id=noor-kundan-jhumka
Subtotal: ₹849 · Shipping: ₹79 · Total: ₹928
Order ref: JAS-ZS3A
Name: …  Address with pincode: …
```
She confirms stock, sends her UPI ID or QR code, **checks the money has arrived in her bank or UPI app**, then ships. She can use Shiprocket's dashboard or any courier and sends the tracking number on WhatsApp.

**Add or edit a product**: use the admin page (see above).

---

## Turning on Razorpay later
The full checkout (Razorpay payments, COD, automatic Shiprocket orders, order database, admin page) is in `razorpay-later/`, already built and tested. When order volume makes WhatsApp too slow, move those files back, follow the setup notes inside, and switch the cart button back to checkout. It takes about an hour, after Razorpay KYC is approved.
