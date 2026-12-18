// GET /api/order?id=...&t=... -> public order status for the confirmation page
import { json, fail, getOrder, publicOrder, safeEqual } from "../_lib/core.js";

export async function onRequestGet({ request, env }) {
  const u = new URL(request.url);
  const order = await getOrder(env, u.searchParams.get("id") || "");
  if (!order || !safeEqual(order.token, u.searchParams.get("t") || "")) return fail("Order not found.", 404);
  return json(publicOrder(order));
}
