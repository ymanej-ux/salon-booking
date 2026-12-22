// @ts-nocheck
// Edge Function "maya-webhook": Maya calls this when something happens to a payment.
// This is the ONLY place that marks a deposit as paid.
//
// How it stays safe:
//  - Maya's messages carry NO signature (none in their docs), so we never believe the message itself.
//    We take only the payment id from it, then ask Maya with our SECRET key what really happened.
//  - The address we give Maya ends in ?token=..., a long random word. Calls without it are refused.
//  - The same message may arrive twice. The database function ignores the second one.
//
// Secrets: MAYA_SECRET_KEY, MAYA_WEBHOOK_TOKEN. Deploy with "Verify JWT" OFF (Maya has no Supabase login).

const MAYA = "https://pg-sandbox.paymaya.com";

function reply(status, message) {
  return new Response(JSON.stringify({ message }), { status, headers: { "Content-Type": "application/json" } });
}

function serverHeaders() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = (keys && JSON.parse(keys).default) || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const headers = { apikey: key, "Content-Type": "application/json" };
  if (key.startsWith("eyJ")) headers.Authorization = "Bearer " + key;
  return headers;
}

// compare every character, so the answer time does not hint at the right value
function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function database(name, body) {
  const res = await fetch(Deno.env.get("SUPABASE_URL") + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: serverHeaders(),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error("database " + res.status);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply(405, "METHOD_NOT_ALLOWED");
  const secretKey = Deno.env.get("MAYA_SECRET_KEY");
  const token = Deno.env.get("MAYA_WEBHOOK_TOKEN");
  if (!secretKey || !token) return reply(500, "NOT_CONFIGURED");
  if (!same(new URL(req.url).searchParams.get("token") || "", token)) return reply(401, "BAD_TOKEN");

  let id;
  try {
    id = String((await req.json()).id || "");
  } catch {
    return reply(400, "BAD_REQUEST");
  }
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) return reply(400, "BAD_REQUEST");

  try {
    const res = await fetch(MAYA + "/payments/v1/payments/" + id, { headers: { Authorization: "Basic " + btoa(secretKey + ":") } });
    if (res.status === 404) return reply(200, "UNKNOWN_PAYMENT");
    if (!res.ok) return reply(502, "PAYMENT_SERVICE"); // Maya will send the message again
    const payment = await res.json();
    const reference = String(payment.requestReferenceNumber || "");

    if (["PAYMENT_FAILED", "PAYMENT_EXPIRED", "PAYMENT_CANCELLED"].includes(payment.status)) {
      // Nothing is marked paid. The next try gets a new checkout page.
      await database("deposit_closed", { p_reference: reference });
      return reply(200, "NOTED");
    }
    if (payment.status !== "PAYMENT_SUCCESS" || payment.currency !== "PHP") return reply(200, "IGNORED");

    const result = await database("deposit_paid", {
      p_reference: reference,
      p_payment: payment.id,
      p_amount: Math.round(Number(payment.amount) * 100),
      p_method: (payment.fundSource && payment.fundSource.type) || null,
    });
    if (result === "unknown" || result === "wrong_amount") console.error("Check this payment by hand:", reference, payment.id, result);
    return reply(200, result);
  } catch (error) {
    console.error(error.message);
    return reply(500, "SERVER_ERROR");
  }
});
