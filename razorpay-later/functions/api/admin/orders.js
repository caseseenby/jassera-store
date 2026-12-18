// Owner-only order list and actions. Protected by the ADMIN_PASSWORD secret.
import { json, fail, loadStore, getOrder, safeEqual } from "../../_lib/core.js";
import { createShipment, shiprocketReady } from "../../_lib/shiprocket.js";

function authorised(request, env) {
  const h = request.headers.get("authorization") || "";
  return env.ADMIN_PASSWORD && env.ADMIN_PASSWORD.length >= 10 && safeEqual(h, "Bearer " + env.ADMIN_PASSWORD);
}

export async function onRequestGet({ request, env }) {
  if (!authorised(request, env)) return fail("Wrong password.", 401);
  const status = new URL(request.url).searchParams.get("status");
  const q = status
    ? env.DB.prepare("SELECT * FROM orders WHERE status = ? ORDER BY created_at DESC LIMIT 200").bind(status)
    : env.DB.prepare("SELECT * FROM orders WHERE status != 'pending' OR created_at > datetime('now','-2 days') ORDER BY created_at DESC LIMIT 200");
  const { results } = await q.all();
  return json(results.map(r => ({ ...r, token: undefined, items: JSON.parse(r.items), customer: JSON.parse(r.customer) })));
}

const STATUSES = ["confirmed", "paid", "shipped", "delivered", "cancelled", "refunded"];

export async function onRequestPost({ request, env }) {
  if (!authorised(request, env)) return fail("Wrong password.", 401);
  const { id, action, status } = await request.json().catch(() => ({}));
  const order = await getOrder(env, String(id || ""));
  if (!order) return fail("Order not found.", 404);

  if (action === "retry-ship") {
    if (!shiprocketReady(env)) return fail("Shiprocket is not connected yet.");
    if (!["paid", "confirmed"].includes(order.status)) return fail("Only paid or confirmed orders can be sent to Shiprocket.");
    const { config } = await loadStore(env, request);
    try {
      const s = await createShipment(env, order, config);
      await env.DB.prepare("UPDATE orders SET shiprocket_order_id = ?, shipment_id = ?, awb = ?, courier = ?, ship_error = NULL WHERE id = ?")
        .bind(String(s.shiprocketOrderId ?? ""), String(s.shipmentId ?? ""), s.awb, s.courier, order.id).run();
      return json({ ok: true });
    } catch (e) {
      await env.DB.prepare("UPDATE orders SET ship_error = ? WHERE id = ?").bind(e.message.slice(0, 500), order.id).run();
      return fail(e.message, 502);
    }
  }
  if (action === "set-status") {
    if (!STATUSES.includes(status)) return fail("Unknown status.");
    await env.DB.prepare("UPDATE orders SET status = ? WHERE id = ?").bind(status, order.id).run();
    return json({ ok: true });
  }
  return fail("Unknown action.");
}
