import { getOrder } from "./core.js";
import { createShipment, shiprocketReady } from "./shiprocket.js";
import { sendOrderEmails } from "./email.js";

// Mark a prepaid order paid. Safe to call twice (browser callback + webhook):
// only the call that flips pending -> paid goes on to ship and email.
export async function markPaid(env, ctx, orderId, paymentId, config) {
  const res = await env.DB.prepare(
    "UPDATE orders SET status = 'paid', razorpay_payment_id = ?, paid_at = ? WHERE id = ? AND status = 'pending'"
  ).bind(paymentId, new Date().toISOString(), orderId).run();
  if (res.meta.changes === 1) await afterConfirmed(env, ctx, orderId, config);
}

// COD orders are confirmed straight away.
export async function confirmCod(env, ctx, orderId, config) {
  const res = await env.DB.prepare(
    "UPDATE orders SET status = 'confirmed' WHERE id = ? AND status = 'pending'"
  ).bind(orderId).run();
  if (res.meta.changes === 1) await afterConfirmed(env, ctx, orderId, config);
}

async function afterConfirmed(env, ctx, orderId, config) {
  const order = await getOrder(env, orderId);
  const work = (async () => {
    if (shiprocketReady(env)) {
      try {
        const s = await createShipment(env, order, config);
        await env.DB.prepare(
          "UPDATE orders SET shiprocket_order_id = ?, shipment_id = ?, awb = ?, courier = ?, ship_error = NULL WHERE id = ?"
        ).bind(String(s.shiprocketOrderId ?? ""), String(s.shipmentId ?? ""), s.awb, s.courier, orderId).run();
      } catch (e) {
        console.error("Shiprocket create failed", orderId, e.message);
        await env.DB.prepare("UPDATE orders SET ship_error = ? WHERE id = ?").bind(String(e.message).slice(0, 500), orderId).run();
      }
    }
    try { await sendOrderEmails(env, order, config); } catch (e) { console.error("Email failed", orderId, e.message); }
  })();
  // Finish shipping + email in the background so the customer isn't kept waiting.
  if (ctx && ctx.waitUntil) ctx.waitUntil(work); else await work;
}
