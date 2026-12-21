// Run:  npm test   (checks the "send-confirmation" Edge Function with a FAKE database and a FAKE Resend:
// no real email is ever sent)
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/send-confirmation/index.ts", import.meta.url), "utf8");

let pass = 0, fail = 0;
function check(name, ok, extra = "") {
  console.log((ok ? "✅ " : "❌ ") + name + (ok ? "" : "  " + extra));
  ok ? pass++ : fail++;
}

// ---- A fake world for the function to run in ----
const SECRET = "re_test_SECRET_KEY_123";
let env, calls, bookingRows, resendStatus;
const fakeFetch = async (url, options = {}) => {
  const method = options.method || "GET";
  calls.push({ url: String(url), method, headers: options.headers || {}, body: options.body });
  if (String(url).startsWith("https://api.resend.com/")) return new Response("{}", { status: resendStatus });
  if (method === "PATCH") return new Response(null, { status: 204 });
  return new Response(JSON.stringify(bookingRows), { status: 200 });
};
let handler;
new Function("Deno", "fetch", source)({ env: { get: (k) => env[k] }, serve: (h) => { handler = h; } }, fakeFetch);

const booking = (over = {}) => ({
  id: 5, booking_code: "SB-ABCD1234", customer_name: "Maria Santos", email: "maria@example.com",
  booking_date: "2026-12-22", start_time: "15:00:00", end_time: "15:45:00", status: "confirmed",
  confirmation_sent_at: null, services: { name: "Haircut", price: 250 }, stylists: { name: "Ana" }, ...over,
});

async function call({ body = { booking_id: 5 }, auth = "Bearer OWNER_JWT", method = "POST", rows = [booking()], resend = 200, setEnv = {} } = {}) {
  env = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: "anon", RESEND_API_KEY: SECRET, ...setEnv };
  calls = []; bookingRows = rows; resendStatus = resend;
  const headers = { "Content-Type": "application/json", apikey: "sb_publishable_test" };
  if (auth) headers.authorization = auth;
  const res = await handler(new Request("https://x.supabase.co/functions/v1/send-confirmation", {
    method, headers, body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  }));
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}
const resendCalls = () => calls.filter((c) => c.url.startsWith("https://api.resend.com/"));

// ---- Tests ----
let r = await call({ method: "OPTIONS" });
check("the browser's preflight (OPTIONS) is answered with CORS headers", r.status === 204 && r.headers.get("access-control-allow-origin") === "https://ymanej-ux.github.io");
r = await call({ method: "GET" });
check("GET is refused", r.status === 405);
r = await call({ auth: null });
check("no login -> 401 and nothing is sent", r.status === 401 && resendCalls().length === 0);
r = await call({ body: "not json" });
check("broken request body -> 400", r.status === 400);
r = await call({ body: { booking_id: "abc" } });
check("booking_id that is not a number -> 400", r.status === 400);
r = await call({ body: { booking_id: "5 or 1=1" } });
check("a sneaky booking_id is refused (no injection into the query)", r.status === 400 && calls.length === 0);

r = await call({ rows: [] });
check("not staff / unknown booking: the database shows no row -> 404, nothing is sent", r.status === 404 && resendCalls().length === 0);
r = await call({ rows: [booking({ status: "pending" })] });
check("a PENDING booking is not emailed (409)", r.status === 409 && resendCalls().length === 0);
r = await call({ rows: [booking({ status: "cancelled" })] });
check("a CANCELLED booking is not emailed (409)", r.status === 409 && resendCalls().length === 0);
r = await call({ rows: [booking({ email: null })] });
check("no email address -> 422, nothing is sent", r.status === 422 && resendCalls().length === 0);
r = await call({ rows: [booking({ confirmation_sent_at: "2026-12-21T01:00:00Z" })] });
check("already emailed -> says so, sends nothing", r.status === 200 && r.json.already === true && resendCalls().length === 0);
r = await call({ rows: [booking({ confirmation_sent_at: "2026-12-21T01:00:00Z" })], body: { booking_id: 5, resend: true } });
check("owner asks to resend -> it is sent again", r.status === 200 && r.json.sent === true && resendCalls().length === 1);
r = await call({ setEnv: { RESEND_API_KEY: undefined } });
check("no Resend key set -> 500 NOT_CONFIGURED", r.status === 500 && r.json.message === "NOT_CONFIGURED");

// Happy path
r = await call();
const read = calls[0], mail = resendCalls()[0], patch = calls.find((c) => c.method === "PATCH");
const sentBody = mail && JSON.parse(mail.body);
check("happy path: answers { sent: true }", r.status === 200 && r.json.sent === true, r.text);
check("the booking is read with the OWNER's login (so row-level security applies)", read.headers.Authorization === "Bearer OWNER_JWT" && read.url.includes("id=eq.5"));
check("exactly one email goes to Resend", resendCalls().length === 1);
check("Resend gets the secret key in the Authorization header", mail.headers.Authorization === "Bearer " + SECRET);
check("the email goes to the customer only", JSON.stringify(sentBody.to) === JSON.stringify(["maria@example.com"]));
check("the subject names the day and time", sentBody.subject === "Booking confirmed: December 22 at 3:00 PM", sentBody.subject);
check("the email has service, stylist, time and booking code",
  ["Haircut", "Ana", "Tuesday, December 22, 2026", "3:00 PM – 3:45 PM", "SB-ABCD1234", "₱250"].every((t) => sentBody.text.includes(t) && sentBody.html.includes(t)), sentBody.text);
check("the default sender is Resend's test address", sentBody.from === "Salon Booking <onboarding@resend.dev>");
check("'sent' is remembered with the owner's login", patch && patch.headers.Authorization === "Bearer OWNER_JWT" && JSON.parse(patch.body).confirmation_sent_at);
check("the secret key is never in the answer to the browser", !r.text.includes(SECRET));

r = await call({ setEnv: { FROM_EMAIL: "Glow Salon <hello@glow.ph>", SALON_NAME: "Glow Salon" } });
const custom = JSON.parse(resendCalls()[0].body);
check("FROM_EMAIL and SALON_NAME secrets are used", custom.from === "Glow Salon <hello@glow.ph>" && custom.text.includes("Glow Salon"));

// A customer who types HTML into their name must not be able to put HTML into the email
r = await call({ rows: [booking({ customer_name: '<img src=x onerror=alert(1)> & "Co"' })] });
const evil = JSON.parse(resendCalls()[0].body);
check("customer-typed HTML is escaped in the email", !evil.html.includes("<img") && evil.html.includes("&lt;img") && evil.html.includes("&amp;"), evil.html);

// Failures
r = await call({ resend: 403 });
check("Resend says no -> 502 EMAIL_FAILED and 'sent' is NOT remembered", r.status === 502 && r.json.message === "EMAIL_FAILED" && !calls.some((c) => c.method === "PATCH"));
check("a failed send does not leak the secret key", !r.text.includes(SECRET));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
