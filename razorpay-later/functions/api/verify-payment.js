import { json, fail, loadStore, getOrder, safeEqual } from "../_lib/core.js";
import { verifyCheckoutSignature } from "../_lib/razorpay.js";
import { markPaid } from "../_lib/fulfil.js";

export async function onRequestPost({ request, env, waitUntil }) {
  let b;
  try { b = await request.json(); } catch { return fail("Invalid request."); }
  const { orderId, token, razorpay_order_id, razorpay_payment_id, razorpay_signature } = b;

  const order = await getOrder(env, String(orderId || ""));
  if (!order || !safeEqual(order.token, String(token || ""))) return fail("Order not found.", 404);
  if (order.razorpay_order_id !== razorpay_order_id) return fail("Payment does not match this order.");

  const ok = await verifyCheckoutSignature(env, razorpay_order_id, String(razorpay_payment_id || ""), String(razorpay_signature || ""));
  if (!ok) return fail("We couldn't verify this payment. If money was deducted, it will be confirmed or refunded automatically — contact us with your order number.", 400);

  const { config } = await loadStore(env, request);
  await markPaid(env, { waitUntil }, order.id, razorpay_payment_id, config);
  return json({ orderId: order.id, status: "paid" });
}
