// Shiprocket: login token (cached in D1), pincode serviceability, order creation.
const base = env => (env.SHIPROCKET_API_BASE || "https://apiv2.shiprocket.in") + "/v1/external";

export const shiprocketReady = env => Boolean(env.SHIPROCKET_EMAIL && env.SHIPROCKET_PASSWORD);

async function token(env, force = false) {
  if (!force) {
    const row = await env.DB.prepare("SELECT value, updated_at FROM settings WHERE key = 'shiprocket_token'").first();
    // Shiprocket tokens last 10 days; refresh after 8.
    if (row && Date.now() - row.updated_at < 8 * 864e5) return row.value;
  }
  const res = await fetch(base(env) + "/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: env.SHIPROCKET_EMAIL, password: env.SHIPROCKET_PASSWORD }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) throw new Error("Shiprocket login failed (" + res.status + ")");
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES ('shiprocket_token', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
  ).bind(data.token, Date.now()).run();
  return data.token;
}

async function call(env, path, init = {}) {
  let t = await token(env);
  const go = tk => fetch(base(env) + path, { ...init, headers: { "content-type": "application/json", authorization: "Bearer " + tk, ...(init.headers || {}) } });
  let res = await go(t);
  if (res.status === 401) { t = await token(env, true); res = await go(t); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error("Shiprocket " + path + " failed: " + res.status + " " + JSON.stringify(data).slice(0, 300));
  return data;
}

export async function checkPincode(env, pincode, weightKg = 0.15) {
  const q = new URLSearchParams({ pickup_postcode: env.SHIPROCKET_PICKUP_PINCODE, delivery_postcode: pincode, weight: String(weightKg), cod: "1" });
  const data = await call(env, "/courier/serviceability/?" + q);
  const couriers = data?.data?.available_courier_companies || [];
  if (!couriers.length) return { serviceable: false, cod: false };
  const fastest = couriers.reduce((a, b) => (Number(a.estimated_delivery_days) <= Number(b.estimated_delivery_days) ? a : b));
  return {
    serviceable: true,
    cod: couriers.some(c => Number(c.cod) === 1),
    days: Number(fastest.estimated_delivery_days) || null,
  };
}

export async function createShipment(env, order, config) {
  const c = order.customer;
  const [first, ...rest] = c.name.split(" ");
  const ist = new Date(new Date(order.created_at).getTime() + 5.5 * 3600e3).toISOString();
  const box = config.shipping.packageCm;
  const body = {
    order_id: order.id,
    order_date: ist.slice(0, 10) + " " + ist.slice(11, 16),
    pickup_location: env.SHIPROCKET_PICKUP_LOCATION || "Primary",
    billing_customer_name: first,
    billing_last_name: rest.join(" ") || ".",
    billing_address: c.address1,
    billing_address_2: c.address2 || "",
    billing_city: c.city,
    billing_pincode: c.pincode,
    billing_state: c.state,
    billing_country: "India",
    billing_email: c.email,
    billing_phone: c.phone,
    shipping_is_billing: true,
    order_items: order.items.map(i => ({ name: i.name, sku: i.id, units: i.qty, selling_price: i.price, discount: 0, tax: 0 })),
    payment_method: order.payment_method === "cod" ? "COD" : "Prepaid",
    shipping_charges: order.shipping,
    transaction_charges: order.cod_fee,
    sub_total: order.subtotal,
    length: box.length, breadth: box.breadth, height: box.height,
    weight: Math.max(0.1, order.weight_grams / 1000),
  };
  const data = await call(env, "/orders/create/adhoc", { method: "POST", body: JSON.stringify(body) });
  return { shiprocketOrderId: data.order_id, shipmentId: data.shipment_id, awb: data.awb_code || null, courier: data.courier_name || null };
}
