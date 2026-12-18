// Order emails through Resend (optional). Set RESEND_API_KEY and EMAIL_FROM to turn on.
const inr = n => "₹" + Number(n).toLocaleString("en-IN");
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function body(order, config, forOwner) {
  const c = order.customer;
  const rows = order.items.map(i => `<tr><td>${esc(i.name)} × ${i.qty}</td><td align="right">${inr(i.price * i.qty)}</td></tr>`).join("");
  return `<div style="font-family:Arial,sans-serif;max-width:520px;color:#1F1B26">
    <h2 style="font-weight:400">${forOwner ? "New order " + order.id : "Thank you, " + esc(c.name.split(" ")[0]) + "!"}</h2>
    <p>${forOwner ? "Payment: " + (order.payment_method === "cod" ? "Cash on delivery" : "Paid online") : "We've received your order <b>" + order.id + "</b> and will pack it within 1–2 working days. You'll get tracking details once it ships."}</p>
    <table width="100%" cellpadding="6" style="border-collapse:collapse">${rows}
      <tr><td>Shipping</td><td align="right">${order.shipping ? inr(order.shipping) : "Free"}</td></tr>
      ${order.cod_fee ? `<tr><td>Cash on delivery fee</td><td align="right">${inr(order.cod_fee)}</td></tr>` : ""}
      <tr><td><b>Total</b></td><td align="right"><b>${inr(order.total)}</b></td></tr></table>
    <p><b>Delivering to</b><br>${esc(c.name)}<br>${esc(c.address1)}${c.address2 ? "<br>" + esc(c.address2) : ""}<br>${esc(c.city)}, ${esc(c.state)} ${esc(c.pincode)}<br>${esc(c.phone)}</p>
    ${forOwner ? "" : `<p>Questions? Reply to this email or WhatsApp us at ${esc(config.contact.phone)}.</p>`}
  </div>`;
}

async function send(env, to, subject, html) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: "Bearer " + env.RESEND_API_KEY, "content-type": "application/json" },
    body: JSON.stringify({ from: env.EMAIL_FROM, to, subject, html }),
  });
  if (!res.ok) throw new Error("Resend " + res.status);
}

export async function sendOrderEmails(env, order, config) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return;
  await send(env, order.customer.email, `Your ${config.brand} order ${order.id}`, body(order, config, false));
  if (env.OWNER_EMAIL) await send(env, env.OWNER_EMAIL, `New order ${order.id} — ${inr(order.total)}`, body(order, config, true));
}
