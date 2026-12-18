import { json, fail, loadStore, priceOrder, validateCustomer, newOrderId, randomToken } from "../_lib/core.js";
import { createRazorpayOrder } from "../_lib/razorpay.js";
import { confirmCod } from "../_lib/fulfil.js";

export async function onRequestPost({ request, env, waitUntil }) {
  let body;
  try { body = await request.json(); } catch { return fail("Invalid request."); }

  const { customer, errors } = validateCustomer(body.customer);
  if (Object.keys(errors).length) return json({ error: "Please check the highlighted fields.", fields: errors }, 400);

  const method = body.method === "cod" ? "cod" : "prepaid";
  const { products, config } = await loadStore(env, request);
  let priced;
  try { priced = priceOrder(body.items, products, config, method); } catch (e) { return fail(e.message); }

  const id = newOrderId();
  const token = randomToken();
  const now = new Date().toISOString();

  let rzp = null;
  if (method === "prepaid") {
    try {
      rzp = await createRazorpayOrder(env, { amountRupees: priced.total, receipt: id, notes: { order_id: id } });
    } catch (e) { return fail(e.message, 502); }
  }

  await env.DB.prepare(
    `INSERT INTO orders (id, token, status, payment_method, items, customer, subtotal, shipping, cod_fee, total, weight_grams, razorpay_order_id, created_at)
     VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, token, method, JSON.stringify(priced.lines), JSON.stringify(customer), priced.subtotal, priced.shipping,
         priced.cod, priced.total, priced.weightGrams, rzp ? rzp.id : null, now).run();

  if (method === "cod") {
    await confirmCod(env, { waitUntil }, id, config);
    return json({ orderId: id, token, status: "confirmed" });
  }

  return json({
    orderId: id, token,
    razorpay: {
      key: env.RAZORPAY_KEY_ID, order_id: rzp.id, amount: rzp.amount, currency: "INR",
      name: config.brand, description: "Order " + id,
      prefill: { name: customer.name, email: customer.email, contact: "+91" + customer.phone },
      notes: { order_id: id }, theme: { color: "#5B2C83" },
    },
  });
}
