// Backup confirmation from Razorpay: catches payments where the customer closed
// the browser before our success page loaded. Point the Razorpay webhook to
// https://YOUR-DOMAIN/api/razorpay-webhook with events: payment.captured, order.paid
import { json, loadStore, getOrderByRazorpayId } from "../_lib/core.js";
import { verifyWebhookSignature } from "../_lib/razorpay.js";
import { markPaid } from "../_lib/fulfil.js";

export async function onRequestPost({ request, env, waitUntil }) {
  const raw = await request.text();
  const ok = await verifyWebhookSignature(env, raw, request.headers.get("x-razorpay-signature"));
  if (!ok) return json({ error: "bad signature" }, 401);

  const evt = JSON.parse(raw);
  const payment = evt?.payload?.payment?.entity;
  if (!payment || !["payment.captured", "order.paid"].includes(evt.event)) return json({ ignored: true });

  const order = await getOrderByRazorpayId(env, payment.order_id);
  if (!order) return json({ ignored: "unknown order" });
  if (Number(payment.amount) !== Math.round(order.total * 100)) {
    console.error("Amount mismatch", order.id, payment.amount, order.total);
    return json({ ignored: "amount mismatch" });
  }
  const { config } = await loadStore(env, request);
  await markPaid(env, { waitUntil }, order.id, payment.id, config);
  return json({ ok: true });
}
