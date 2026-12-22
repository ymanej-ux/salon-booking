// @ts-nocheck
// Edge Function "create-deposit": opens a Maya Checkout page for a booking's deposit.
//
// How it stays safe:
//  - The Maya keys live only here (Supabase Secrets). They are never in a web page.
//  - The customer sends only the booking code and phone number. The AMOUNT is decided here.
//  - SANDBOX only: the address below is Maya's practice server, so no real money can move.
//  - Opening this page does NOT mark anything as paid. Only the webhook does that.
//
// Secrets: MAYA_PUBLIC_KEY, MAYA_SECRET_KEY. Optional: DEPOSIT_PESOS (default 100), SITE_URL, ALLOWED_ORIGIN.
// Deploy with "Verify JWT" OFF (customers have no login).

const MAYA = "https://pg-sandbox.paymaya.com";

const corsHeaders = () => ({
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") || "https://ymanej-ux.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});

function reply(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(), "Content-Type": "application/json" } });
}

// The server key of this Supabase project (Supabase puts it there by itself)
function serverHeaders() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = (keys && JSON.parse(keys).default) || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const headers = { apikey: key, "Content-Type": "application/json" };
  if (key.startsWith("eyJ")) headers.Authorization = "Bearer " + key;
  return headers;
}

async function database(path, body, prefer = "return=representation") {
  const res = await fetch(Deno.env.get("SUPABASE_URL") + "/rest/v1/" + path, {
    method: "POST",
    headers: { ...serverHeaders(), Prefer: prefer },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error("database " + res.status);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const basic = (key) => "Basic " + btoa(key + ":");

async function handle(req) {
  const publicKey = Deno.env.get("MAYA_PUBLIC_KEY") || "";
  const secretKey = Deno.env.get("MAYA_SECRET_KEY") || "";
  if (!publicKey || !secretKey) return reply(500, { message: "NOT_CONFIGURED" });

  let input;
  try {
    input = await req.json();
  } catch {
    return reply(400, { message: "BAD_REQUEST" });
  }
  const code = String((input && input.code) || "").slice(0, 20);
  const phone = String((input && input.phone) || "").slice(0, 30);
  if (!code || !phone) return reply(400, { message: "BAD_REQUEST" });

  const [b] = await database("rpc/deposit_booking", { p_code: code, p_phone: phone });
  if (!b) return reply(404, { message: "NOT_FOUND" });
  if (b.paid) return reply(409, { message: "ALREADY_PAID" });
  if (!b.payable) return reply(409, { message: "NOT_PAYABLE" });

  const amount = Math.round(Math.min(Number(Deno.env.get("DEPOSIT_PESOS") || 100), Number(b.price)) * 100);
  if (!(amount >= 100)) return reply(409, { message: "NOT_PAYABLE" });

  // Reuse the checkout page we opened in the last hour, so one booking is not paid twice
  if (b.open_reference) {
    const old = await fetch(MAYA + "/payments/v1/payments/" + encodeURIComponent(b.open_checkout_id), {
      headers: { Authorization: basic(secretKey) },
    });
    if (!old.ok && old.status !== 404) return reply(502, { message: "PAYMENT_SERVICE" }); // 404: nothing paid yet
    const status = old.ok ? (await old.json()).status : null;
    if (status === "PAYMENT_SUCCESS") return reply(409, { message: "PROCESSING" });
    if (["PAYMENT_FAILED", "PAYMENT_EXPIRED", "PAYMENT_CANCELLED"].includes(status)) {
      await database("rpc/deposit_closed", { p_reference: b.open_reference });
    } else {
      return reply(200, { url: b.open_url });
    }
  }

  const site = Deno.env.get("SITE_URL") || "https://ymanej-ux.github.io/salon-booking/";
  // A new number for every try (Maya allows 36 characters)
  const reference = b.booking_code + "-" + crypto.randomUUID().slice(0, 8);
  const pesos = { value: amount / 100, currency: "PHP" };
  const res = await fetch(MAYA + "/checkout/v1/checkouts", {
    method: "POST",
    headers: { Authorization: basic(publicKey), "Content-Type": "application/json" },
    body: JSON.stringify({
      totalAmount: pesos,
      requestReferenceNumber: reference,
      items: [{ name: "Deposit: " + b.service_name, quantity: 1, totalAmount: pesos }],
      redirectUrl: {
        success: site + "?deposit=success",
        failure: site + "?deposit=cancelled",
        cancel: site + "?deposit=cancelled",
      },
    }),
  });
  if (!res.ok) {
    console.error("Maya refused the checkout:", res.status, await res.text());
    return reply(502, { message: "PAYMENT_SERVICE" });
  }
  const checkout = await res.json();

  // Remember it BEFORE the customer goes there, so the webhook can find it
  await database("payments", {
    booking_id: b.booking_id,
    reference,
    checkout_id: checkout.checkoutId,
    checkout_url: checkout.redirectUrl,
    amount_centavos: amount,
  }, "return=minimal");
  return reply(200, { url: checkout.redirectUrl });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders() });
  if (req.method !== "POST") return reply(405, { message: "METHOD_NOT_ALLOWED" });
  try {
    return await handle(req);
  } catch (error) {
    console.error(error.message);
    return reply(502, { message: "SERVER_ERROR" });
  }
});
