// Run:  npm test   (checks the two Maya functions with a FAKE Maya and a FAKE database:
// no real payment is ever made)
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(`../supabase/functions/${name}/index.ts`, import.meta.url), "utf8");
let pass = 0, fail = 0;
function check(name, ok, extra = "") {
  process.stdout.write((ok ? "✅ " : "❌ ") + name + (ok ? "" : "  " + extra) + "\n");
  ok ? pass++ : fail++;
}
console.error = () => {};

const PUB = "pk-FAKE", SEC = "sk-FAKE", TOKEN = "a-long-random-word-for-testing-only";
let env, calls, world;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const PAY_ID = "11111111-2222-3333-4444-555555555555";
const payment = (over = {}) => ({ id: PAY_ID, status: "PAYMENT_SUCCESS", amount: "100", currency: "PHP", requestReferenceNumber: "SB-ABCD1234-aaaa", fundSource: { type: "card" }, ...over });

const fakeFetch = async (url, options = {}) => {
  calls.push({ url: String(url), method: options.method || "GET", headers: options.headers || {}, body: options.body });
  if (url.includes("rpc/deposit_booking")) return json(world.booking ? [world.booking] : []);
  if (url.includes("rpc/deposit_paid")) return json(world.saved, world.dbStatus);
  if (url.includes("rpc/deposit_closed")) return new Response(null, { status: 204 });
  if (url.includes("/rest/v1/payments")) return new Response(null, { status: 201 });
  if (url.endsWith("/checkout/v1/checkouts")) return json({ checkoutId: PAY_ID, redirectUrl: "https://pay.test/new" }, world.createStatus);
  if (url.includes("/payments/v1/payments/")) return json(world.payment, world.getStatus);
  throw new Error("unexpected address " + url);
};
function load(name) {
  let handler;
  new Function("Deno", "fetch", read(name))({ env: { get: (k) => env[k] }, serve: (h) => { handler = h; } }, fakeFetch);
  return handler;
}
const create = load("create-deposit"), hook = load("maya-webhook");

function reset(over = {}, booking = {}, setEnv = {}) {
  env = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "eyJserver", MAYA_PUBLIC_KEY: PUB, MAYA_SECRET_KEY: SEC, MAYA_WEBHOOK_TOKEN: TOKEN, ...setEnv };
  calls = [];
  world = {
    booking: { booking_id: 5, booking_code: "SB-ABCD1234", service_name: "Haircut", price: 250, payable: true, paid: false, open_reference: null, open_checkout_id: null, open_url: null, ...booking },
    payment: payment(), getStatus: 200, createStatus: 200, saved: "paid", dbStatus: 200, ...over,
  };
}
async function result(res) {
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) };
}
const ask = async (body = { code: "SB-ABCD1234", phone: "09171234567" }) =>
  result(await create(new Request("https://x/functions/v1/create-deposit", { method: "POST", body: JSON.stringify(body) })));
const made = () => calls.filter((c) => c.url.endsWith("/checkout/v1/checkouts"));
const amountSent = () => JSON.parse(made()[0].body).totalAmount.value;
const rows = () => calls.filter((c) => c.url.endsWith("/rest/v1/payments"));
const open = { open_reference: "SB-ABCD1234-aaaa", open_checkout_id: PAY_ID, open_url: "https://pay.test/old" };

// ---- create-deposit ----
reset(); let r = await ask();
check("opens a checkout page", r.status === 200 && r.json.url === "https://pay.test/new", r.text);
check("only Maya's sandbox is called", made()[0].url.startsWith("https://pg-sandbox.paymaya.com/"));
check("the checkout is made with the public key", made()[0].headers.Authorization === "Basic " + btoa(PUB + ":"));
check("the amount is ₱100, decided by the server", amountSent() === 100);
const sent = JSON.parse(made()[0].body), row = JSON.parse(rows()[0].body);
check("saved before the customer goes there, with our reference", row.reference === sent.requestReferenceNumber && row.amount_centavos === 10000 && row.reference.length <= 36);
check("no key is in the answer to the browser", !r.text.includes(PUB) && !r.text.includes(SEC));
reset(); await ask({ code: "SB-ABCD1234", phone: "09171234567", amount: 1 });
check("an amount sent by the browser is ignored", amountSent() === 100);
reset({}, {}, { DEPOSIT_PESOS: "500" }); await ask();
check("the deposit is never more than the price", amountSent() === 250);
reset(); world.booking = null; r = await ask();
check("wrong code or phone -> 404, Maya is not called", r.status === 404 && made().length === 0);
reset({}, { paid: true }); r = await ask();
check("already paid -> no second checkout", r.json.message === "ALREADY_PAID" && made().length === 0);
reset({}, { payable: false }); r = await ask();
check("cancelled or past booking -> cannot pay", r.json.message === "NOT_PAYABLE" && made().length === 0);
reset({ getStatus: 404, payment: {} }, open); r = await ask();
check("an open checkout page is reused", r.json.url === "https://pay.test/old" && made().length === 0, r.text);
reset({}, open); r = await ask();
check("paid at Maya but webhook not in yet -> wait, do not pay twice", r.json.message === "PROCESSING" && made().length === 0);
reset({ payment: payment({ status: "PAYMENT_FAILED" }) }, open); r = await ask();
check("after a failed payment a new checkout page is made", r.json.url === "https://pay.test/new" && calls.some((c) => c.url.includes("rpc/deposit_closed")));
reset({ getStatus: 500 }, open); r = await ask();
check("cannot check the old page -> no new one", r.status === 502 && made().length === 0);
reset({ createStatus: 401 }); r = await ask();
check("Maya error -> friendly error, nothing saved", r.status === 502 && rows().length === 0);

// ---- webhook ----
const send = async (body = { id: PAY_ID, status: "PAYMENT_SUCCESS" }, token = TOKEN) =>
  result(await hook(new Request("https://x/functions/v1/maya-webhook?token=" + token, { method: "POST", body: JSON.stringify(body) })));
const saved = () => calls.filter((c) => c.url.includes("rpc/deposit_paid"));

reset(); r = await send();
const args = saved().length && JSON.parse(saved()[0].body);
check("a real paid payment marks the deposit paid", r.status === 200 && args.p_reference === "SB-ABCD1234-aaaa" && args.p_amount === 10000 && args.p_method === "card", r.text);
check("Maya is asked with the secret key", calls[0].headers.Authorization === "Basic " + btoa(SEC + ":"));
reset(); r = await send(undefined, "wrong");
check("wrong token -> 401, nothing is asked or saved", r.status === 401 && calls.length === 0);
reset({ payment: payment({ status: "PENDING_PAYMENT" }) }); r = await send({ id: PAY_ID, status: "PAYMENT_SUCCESS", isPaid: true, amount: "100" });
check("a FAKE 'paid' message is not believed", saved().length === 0);
reset({ getStatus: 404 }); r = await send();
check("an invented payment id marks nothing", r.status === 200 && saved().length === 0);
reset(); r = await send({ id: "../../webhooks" });
check("a strange id is refused", r.status === 400 && calls.length === 0);
reset({ payment: payment({ status: "PAYMENT_CANCELLED" }) }); r = await send();
check("a cancelled payment closes the checkout, marks nothing paid", r.status === 200 && saved().length === 0 && calls.some((c) => c.url.includes("rpc/deposit_closed")));
reset({ payment: payment({ currency: "USD" }) }); r = await send();
check("the wrong currency is not accepted", saved().length === 0);
reset({ saved: "already" }); r = await send();
check("the same message again is answered OK", r.status === 200 && r.json.message === "already");
reset({ getStatus: 500 }); r = await send();
check("Maya down -> error, so the message is sent again", r.status === 502);
reset({ dbStatus: 500 }); r = await send();
check("database down -> error, so the message is sent again", r.status === 500);

process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
