// GET /api/pincode?pin=400001 -> { city, state, serviceable, cod, days }
import { json, fail } from "../_lib/core.js";
import { checkPincode, shiprocketReady } from "../_lib/shiprocket.js";

export async function onRequestGet({ request, env }) {
  const pin = new URL(request.url).searchParams.get("pin") || "";
  if (!/^[1-9]\d{5}$/.test(pin)) return fail("Enter a 6-digit pincode.");

  const lookup = fetch("https://api.postalpincode.in/pincode/" + pin)
    .then(r => r.json())
    .then(d => {
      const po = d?.[0]?.PostOffice?.[0];
      return po ? { city: po.District, state: po.State } : {};
    })
    .catch(() => ({}));

  const service = shiprocketReady(env)
    ? checkPincode(env, pin).catch(e => { console.error(e.message); return { serviceable: null }; })
    : Promise.resolve({ serviceable: null });

  const [place, ship] = await Promise.all([lookup, service]);
  return json({ ...place, ...ship });
}
