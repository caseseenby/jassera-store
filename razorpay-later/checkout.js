// Checkout: delivery form, pincode check, Razorpay payment, COD.
(async () => {
  const form = document.getElementById("checkout");
  const summary = document.getElementById("summary");
  const payOptions = document.getElementById("pay-options");
  const payBtn = document.getElementById("pay-btn");
  const errBox = document.getElementById("form-error");
  const pinMsg = document.getElementById("pin-msg");
  const cfg = await J.config();
  let lines = await J.cartLines();
  let pinCodOk = true;

  if (!lines.length) {
    form.outerHTML = `<div class="empty"><h1>Your cart is empty</h1><p class="muted">Add something to your cart to check out.</p><a class="btn" href="/shop.html">Browse the shop</a></div>`;
    return;
  }

  // Restore saved details for returning customers.
  try {
    const saved = JSON.parse(localStorage.getItem("jassera_address") || "{}");
    Object.entries(saved).forEach(([k, v]) => { if (form.elements[k]) form.elements[k].value = v; });
  } catch {}

  const method = () => (form.querySelector("input[name=method]:checked") || {}).value || "prepaid";

  function renderPayOptions() {
    const base = J.totals(lines, cfg, "prepaid");
    const codAllowed = cfg.shipping.codEnabled && base.total <= cfg.shipping.codMaxOrder && pinCodOk;
    const current = method();
    payOptions.innerHTML = `
      <label class="pay-option"><input type="radio" name="method" value="prepaid" ${current !== "cod" || !codAllowed ? "checked" : ""}>
        <span>Pay online<small>UPI, cards, netbanking and wallets</small></span></label>
      ${cfg.shipping.codEnabled ? `<label class="pay-option" ${codAllowed ? "" : 'style="opacity:.55"'}>
        <input type="radio" name="method" value="cod" ${codAllowed ? "" : "disabled"} ${current === "cod" && codAllowed ? "checked" : ""}>
        <span>Cash on delivery<small>${codAllowed ? J.rupees(cfg.shipping.codFee) + " extra handling fee"
          : !pinCodOk ? "Not available for this pincode" : "Available on orders up to " + J.rupees(cfg.shipping.codMaxOrder)}</small></span></label>` : ""}`;
  }

  function renderSummary() {
    const t = J.totals(lines, cfg, method());
    summary.innerHTML = `${lines.map(l => `<div class="line-item" style="grid-template-columns:56px 1fr auto">
        ${J.archHTML(l.product)}<div><h3>${J.esc(l.product.name)}</h3><span class="muted">Qty ${l.qty}</span></div><span>${J.rupees(l.product.price * l.qty)}</span></div>`).join("")}
      <table class="totals" style="margin-top:.5rem"><tr><td>Subtotal</td><td>${J.rupees(t.subtotal)}</td></tr>
        <tr><td>Shipping</td><td>${t.shipping ? J.rupees(t.shipping) : "Free"}</td></tr>
        ${t.cod ? `<tr><td>Cash on delivery fee</td><td>${J.rupees(t.cod)}</td></tr>` : ""}
        <tr class="total"><td>Total</td><td>${J.rupees(t.total)}</td></tr></table>`;
    payBtn.textContent = method() === "cod" ? "Place order" : "Pay " + J.rupees(t.total);
  }

  payOptions.addEventListener("change", renderSummary);
  renderPayOptions();
  renderSummary();

  // Pincode: fill city/state and check courier coverage.
  const pin = form.elements.pincode;
  pin.addEventListener("input", async () => {
    pin.value = pin.value.replace(/\D/g, "");
    if (pin.value.length !== 6) { pinMsg.textContent = ""; return; }
    pinMsg.textContent = "Checking delivery…";
    try {
      const r = await fetch("/api/pincode?pin=" + pin.value).then(r => r.json());
      if (r.city && !form.elements.city.value) form.elements.city.value = r.city;
      if (r.state && !form.elements.state.value) form.elements.state.value = r.state;
      if (r.serviceable === false) { pinMsg.textContent = "Sorry, we can't deliver to this pincode yet."; pinCodOk = false; }
      else {
        pinCodOk = r.cod !== false;
        pinMsg.textContent = r.days ? `Delivers in about ${r.days} days.` : r.city ? `Delivering to ${r.city}.` : "";
      }
    } catch { pinMsg.textContent = ""; }
    renderPayOptions(); renderSummary();
  });
  form.elements.phone.addEventListener("input", e => (e.target.value = e.target.value.replace(/\D/g, "")));

  function showErrors(fields = {}, message) {
    form.querySelectorAll(".field-error").forEach(e => e.remove());
    form.querySelectorAll("[aria-invalid]").forEach(e => e.removeAttribute("aria-invalid"));
    Object.entries(fields).forEach(([k, msg]) => {
      const el = form.elements[k]; if (!el) return;
      el.setAttribute("aria-invalid", "true");
      const d = document.createElement("div"); d.className = "field-error"; d.textContent = msg;
      el.insertAdjacentElement("afterend", d);
    });
    errBox.hidden = !message; errBox.textContent = message || "";
    const first = Object.keys(fields)[0];
    if (first) form.elements[first].focus();
  }

  function busy(on, label) {
    payBtn.disabled = on;
    if (on) payBtn.textContent = label || "Please wait…"; else renderSummary();
  }

  const goToOrder = (id, token) => { J.clearCart(); location.href = `/order.html?id=${encodeURIComponent(id)}&t=${encodeURIComponent(token)}`; };

  form.addEventListener("submit", async e => {
    e.preventDefault();
    if (pinMsg.textContent.startsWith("Sorry")) return showErrors({ pincode: "We can't deliver to this pincode yet." });
    const customer = Object.fromEntries(["name", "phone", "email", "address1", "address2", "pincode", "city", "state"].map(k => [k, form.elements[k].value.trim()]));
    try { localStorage.setItem("jassera_address", JSON.stringify(customer)); } catch {}
    showErrors();
    busy(true);
    let data;
    try {
      const res = await fetch("/api/create-order", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ items: J.readCart(), customer, method: method() }),
      });
      data = await res.json();
      if (!res.ok) { busy(false); return showErrors(data.fields, data.error || "Something went wrong. Please try again."); }
    } catch {
      busy(false); return showErrors({}, "Couldn't reach the shop. Check your internet connection and try again.");
    }

    if (data.status === "confirmed") return goToOrder(data.orderId, data.token);

    if (typeof Razorpay === "undefined") { busy(false); return showErrors({}, "The payment window didn't load. Refresh the page and try again."); }
    const rzp = new Razorpay({
      ...data.razorpay,
      handler: async resp => {
        busy(true, "Confirming payment…");
        try {
          const v = await fetch("/api/verify-payment", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ orderId: data.orderId, token: data.token, ...resp }),
          });
          // Even if verification has a hiccup, the webhook will confirm a real payment; the order page shows live status.
          goToOrder(data.orderId, data.token);
          if (!v.ok) console.warn("verify failed", await v.text());
        } catch { goToOrder(data.orderId, data.token); }
      },
      modal: { ondismiss: () => { busy(false); showErrors({}, "Payment was cancelled. Your cart is saved, so you can try again."); } },
    });
    rzp.on("payment.failed", r => { showErrors({}, "Payment failed: " + (r.error && r.error.description || "please try another method.")); });
    rzp.open();
  });
})();
