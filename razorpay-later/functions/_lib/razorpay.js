import { hmacHex, safeEqual } from "./core.js";

const base = env => env.RAZORPAY_API_BASE || "https://api.razorpay.com";

export async function createRazorpayOrder(env, { amountRupees, receipt, notes }) {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) throw new Error("Online payment is not set up yet.");
  const res = await fetch(base(env) + "/v1/orders", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Basic " + btoa(env.RAZORPAY_KEY_ID + ":" + env.RAZORPAY_KEY_SECRET),
    },
    body: JSON.stringify({ amount: Math.round(amountRupees * 100), currency: "INR", receipt, notes }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.id) {
    console.error("Razorpay order error", res.status, JSON.stringify(data));
    throw new Error("Could not start the payment. Please try again.");
  }
  return data;
}

// Checkout signature: HMAC_SHA256(order_id + "|" + payment_id, key_secret)
export async function verifyCheckoutSignature(env, rzpOrderId, paymentId, signature) {
  const expected = await hmacHex(env.RAZORPAY_KEY_SECRET, rzpOrderId + "|" + paymentId);
  return safeEqual(expected, signature);
}

// Webhook signature: HMAC_SHA256(raw body, webhook secret)
export async function verifyWebhookSignature(env, rawBody, signature) {
  if (!env.RAZORPAY_WEBHOOK_SECRET) return false;
  const expected = await hmacHex(env.RAZORPAY_WEBHOOK_SECRET, rawBody);
  return safeEqual(expected, signature || "");
}
