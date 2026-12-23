// Run:  npm run check:live
// "Play the attacker": talk to the REAL Supabase project with only the public key (the one every visitor
// has) and check that the doors are locked. It only READS or sends requests that must be refused.
// It never creates, changes or deletes a real booking.
import { readFileSync } from "node:fs";

const config = readFileSync(new URL("../config.js", import.meta.url), "utf8");
const URL_ = config.match(/SUPABASE_URL = "([^"]+)"/)[1];
const KEY = config.match(/SUPABASE_KEY = "([^"]+)"/)[1];
if (URL_.includes("YOUR-PROJECT")) throw new Error("config.js still has the placeholder URL");

let ok = 0, bad = 0, warn = 0;
const pass = (name) => { console.log("✅ " + name); ok++; };
const fail = (name, why = "") => { console.log("❌ " + name + (why ? "  " + why : "")); bad++; };
const note = (name, why = "") => { console.log("⚠️  " + name + (why ? "  " + why : "")); warn++; };

async function call(path, { method = "GET", body, headers = {} } = {}) {
  const res = await fetch(URL_ + path, {
    method,
    headers: { apikey: KEY, "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
}
const empty = (r) => r.status < 300 && Array.isArray(r.json) && r.json.length === 0;
const refused = (r) => r.status >= 400 || empty(r);
// For an INSERT we send deliberately BAD data (so nothing real could ever be created). Only 401/403 proves
// the LOCK refused it. A 400 (bad data) would mean the lock let us in and only the data check stopped us.
const locked = (r) => r.status === 401 || r.status === 403;

// 1. The key must be the PUBLIC kind
KEY.startsWith("sb_publishable_") ? pass("config.js holds a publishable key (public by design)") : fail("config.js key is not a publishable key", KEY.slice(0, 12));
// A real secret key looks like sb_secret_... or is an old-style token (eyJ...) whose role is service_role
const oldTokens = config.match(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g) || [];
const leaked = /sb_secret_[A-Za-z0-9_-]{10,}/.test(config) ||
  oldTokens.some((t) => Buffer.from(t.split(".")[1], "base64url").toString().includes("service_role"));
leaked ? fail("config.js contains a SECRET key! Remove it and rotate the key in Supabase.") : pass("config.js contains no secret key");

// 2. Bookings hold names and phone numbers: strangers must see and change NOTHING
let r = await call("/rest/v1/bookings?select=*");
empty(r) ? pass("a stranger reads 0 bookings") : fail("a stranger can read bookings!", r.text.slice(0, 120));
r = await call("/rest/v1/bookings?select=customer_name,contact_number,email");
empty(r) ? pass("a stranger cannot read names, phone numbers or emails") : fail("personal data is readable!", r.text.slice(0, 120));
r = await call("/rest/v1/bookings", { method: "POST", body: {}, headers: { Prefer: "return=minimal" } });
locked(r) ? pass("a stranger cannot insert into bookings directly (HTTP " + r.status + ")") : fail("the lock did not refuse a direct insert into bookings!", r.status + " " + r.text.slice(0, 120));
r = await call("/rest/v1/bookings?id=eq.-1", { method: "PATCH", body: { status: "confirmed" }, headers: { Prefer: "return=representation" } });
refused(r) ? pass("a stranger cannot change bookings") : fail("a stranger could change a booking!", r.text.slice(0, 120));
r = await call("/rest/v1/bookings?id=eq.-1", { method: "DELETE", headers: { Prefer: "return=representation" } });
refused(r) ? pass("a stranger cannot delete bookings") : fail("a stranger could delete a booking!", r.text.slice(0, 120));

// 3. The staff list and the shop's menu
r = await call("/rest/v1/salon_staff?select=*");
empty(r) ? pass("a stranger cannot see who is staff") : fail("the staff list is readable!", r.text.slice(0, 120));
r = await call("/rest/v1/salon_staff", { method: "POST", body: { user_id: "00000000-0000-0000-0000-000000000000" }, headers: { Prefer: "return=minimal" } });
locked(r) ? pass("a stranger cannot add themselves as staff (HTTP " + r.status + ")") : fail("the lock did not refuse adding a staff member!", r.status + " " + r.text.slice(0, 120));
for (const table of ["services", "stylists"]) {
  r = await call(`/rest/v1/${table}?id=eq.-1`, { method: "PATCH", body: { name: "hacked" }, headers: { Prefer: "return=representation" } });
  refused(r) ? pass(`a stranger cannot change ${table}`) : fail(`a stranger could change ${table}!`, r.text.slice(0, 120));
  // name "x" is too short on purpose (the table requires 2+ letters), so nothing real could be created
  r = await call(`/rest/v1/${table}`, { method: "POST", body: { name: "x" }, headers: { Prefer: "return=minimal" } });
  locked(r) ? pass(`a stranger cannot add to ${table} (HTTP ${r.status})`) : fail(`the lock did not refuse adding to ${table}!`, r.status + " " + r.text.slice(0, 120));
}
r = await call("/rest/v1/services?select=name,minutes,price");
r.status === 200 && r.json.length > 0 ? pass("the menu (services) is public on purpose: " + r.json.length + " rows") : note("could not read services", String(r.status));

// 4. The functions customers may call must not leak data
r = await call("/rest/v1/rpc/get_booking", { method: "POST", body: { p_code: "SB-00000000", p_phone: "09000000000" } });
r.status === 200 && Array.isArray(r.json) && r.json.length === 0 ? pass("get_booking with a wrong code + phone returns nothing") : fail("get_booking behaved oddly", r.text.slice(0, 120));
r = await call("/rest/v1/rpc/get_booking", { method: "POST", body: { p_code: "' or 1=1 --", p_phone: "' or '1'='1" } });
r.status === 200 && r.json.length === 0 ? pass("a SQL-injection style code returns nothing") : fail("get_booking answered a weird code", r.text.slice(0, 120));
r = await call("/rest/v1/rpc/cancel_booking", { method: "POST", body: { p_code: "SB-00000000", p_phone: "09000000000" } });
r.status === 200 && r.json === false ? pass("cancel_booking with a wrong code + phone does nothing") : fail("cancel_booking behaved oddly", r.text.slice(0, 120));
r = await call("/rest/v1/rpc/create_booking", { method: "POST", body: { p_service: 1, p_stylist: 1, p_date: "2000-01-01", p_start: 600, p_name: "x", p_phone: "1", p_email: null } });
r.status >= 400 ? pass("create_booking refuses bad data (HTTP " + r.status + ", " + (r.json?.message || "") + ")") : fail("create_booking accepted bad data!", r.text.slice(0, 120));

// The phone is bad on purpose, so nothing can be created. The NEW database rules refuse the link in the name first.
r = await call("/rest/v1/rpc/create_booking", { method: "POST", body: { p_service: 1, p_stylist: 1, p_date: "2000-01-01", p_start: 600, p_name: "www.example.com", p_phone: "1", p_email: null } });
r.json?.message === "BAD_NAME" ? pass("a web link in a name is refused") : fail("the database is not updated yet: run supabase-setup.sql again", r.json?.message);

// 5. The Edge Function must demand the OWNER's login
r = await call("/functions/v1/send-confirmation", { method: "POST", body: { booking_id: 1 } });
if (r.status === 404) note("the email function is not deployed yet (nothing to check)");
else r.status === 401 || r.status === 403 ? pass("the email function refuses a stranger (HTTP " + r.status + ")") : fail("the email function answered a stranger!", r.status + " " + r.text.slice(0, 120));

// 6. Can strangers create Supabase accounts? (Only the owner needs one.)
r = await call("/auth/v1/settings");
if (r.status === 200 && r.json) {
  r.json.disable_signup === true
    ? pass("sign-ups are OFF: nobody can create an account with the public key")
    : note("sign-ups are ON. Anyone can create an account. They still cannot see bookings, but turn it off: Supabase > Authentication > Sign In / Providers > 'Allow new users to sign up' OFF");
} else note("could not read the auth settings", String(r.status));

console.log(`\n${ok} passed, ${bad} failed, ${warn} warning(s)`);
process.exit(bad ? 1 : 0);
