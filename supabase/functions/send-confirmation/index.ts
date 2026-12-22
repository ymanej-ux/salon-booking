// @ts-nocheck
// Edge Function "send-confirmation": emails the customer when the owner confirms a booking.
//
// How it stays safe:
//  - The page sends the OWNER's login (a JWT). We read the booking with THAT login, so the database's
//    row-level security decides: only salon staff can see bookings. A customer or a stranger gets nothing.
//  - The Resend API key lives only in Supabase Secrets (RESEND_API_KEY). It is never in a web page.
//  - We email only bookings whose status is "confirmed", and only once (unless the owner asks to resend).
//  - Everything the customer typed is HTML-escaped before it goes into the email.
//
// Secrets to set (Edge Functions > Secrets):
//   RESEND_API_KEY   required: your key from resend.com
//   FROM_EMAIL       optional: like  Salon Booking <booking@yourdomain.com>
//                    (default: Salon Booking <onboarding@resend.dev>, which Resend lets you use only
//                     to send to the email address of your own Resend account, for testing)
//   SALON_NAME       optional: shown in the email (default: Salon Booking)
//   SITE_URL         optional: link in the email (default: https://ymanej-ux.github.io/salon-booking/)
//   ALLOWED_ORIGIN   optional: the web address the admin page runs on (default: https://ymanej-ux.github.io)

const corsHeaders = () => ({
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") || "https://ymanej-ux.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});

function reply(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(), "Content-Type": "application/json" } });
}

function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// "15:30:00" -> "3:30 PM"
function clock(time) {
  const [h, m] = String(time).split(":").map(Number);
  return (h % 12 || 12) + ":" + String(m).padStart(2, "0") + (h < 12 ? " AM" : " PM");
}

// "2026-12-22" -> "Tuesday, December 22, 2026"
function longDate(date) {
  return new Date(date + "T00:00:00Z").toLocaleDateString("en-US", {
    weekday: "long", year: "numeric", month: "long", day: "numeric", timeZone: "UTC",
  });
}

function buildEmail(b, salon, siteUrl, deposit) {
  const payNote = deposit ? "₱" + deposit + " deposit paid, the rest at the salon" : "pay at the salon";
  const when = longDate(b.booking_date) + ", " + clock(b.start_time) + " – " + clock(b.end_time);
  const price = "₱" + Number(b.services.price);
  const shortDate = new Date(b.booking_date + "T00:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
  const subject = "Booking confirmed: " + shortDate + " at " + clock(b.start_time);
  const text = [
    "Hi " + b.customer_name + ",",
    "",
    "Your booking at " + salon + " is confirmed.",
    "",
    "Service: " + b.services.name + " (" + price + ", " + payNote + ")",
    "Stylist: " + b.stylists.name,
    "When: " + when,
    "Booking code: " + b.booking_code,
    "",
    "Need to cancel? Open " + siteUrl + " > Check or cancel my booking, and type your code and mobile number.",
    "",
    "See you soon!",
    salon,
  ].join("\n");
  const row = (label, value) =>
    '<tr><td style="padding:6px 16px 6px 0;color:#555">' + label + '</td><td style="padding:6px 0"><strong>' + escapeHtml(value) + "</strong></td></tr>";
  const html =
    '<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#13231f">' +
    "<h2>Your booking is confirmed</h2>" +
    "<p>Hi " + escapeHtml(b.customer_name) + ", your booking at " + escapeHtml(salon) + " is confirmed.</p>" +
    '<table style="border-collapse:collapse">' +
    row("Service", b.services.name + " (" + price + ", " + payNote + ")") +
    row("Stylist", b.stylists.name) +
    row("When", when) +
    row("Booking code", b.booking_code) +
    "</table>" +
    "<p>Need to cancel? Open <a href=\"" + escapeHtml(siteUrl) + "\">" + escapeHtml(siteUrl) + "</a>, then &ldquo;Check or cancel my booking&rdquo;, and type your code and mobile number.</p>" +
    "<p>See you soon!<br>" + escapeHtml(salon) + "</p></div>";
  return { subject, text, html };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders() });
  if (req.method !== "POST") return reply(405, { message: "METHOD_NOT_ALLOWED" });

  const auth = req.headers.get("authorization");
  if (!auth) return reply(401, { message: "NOT_SIGNED_IN" });

  let input;
  try {
    input = await req.json();
  } catch {
    return reply(400, { message: "BAD_REQUEST" });
  }
  const id = Number(input && input.booking_id);
  if (!Number.isInteger(id) || id <= 0) return reply(400, { message: "BAD_REQUEST" });

  const base = Deno.env.get("SUPABASE_URL");
  const apikey = req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY");
  const asOwner = { apikey, Authorization: auth, "Content-Type": "application/json" };

  // 1. Read the booking AS THE OWNER. A person who is not staff sees no rows (row-level security).
  const url =
    base + "/rest/v1/bookings?id=eq." + id +
    "&select=id,booking_code,customer_name,email,booking_date,start_time,end_time,status,confirmation_sent_at,services(name,price),stylists(name)";
  let res;
  try {
    res = await fetch(url, { headers: asOwner });
  } catch {
    return reply(502, { message: "DATABASE_UNREACHABLE" });
  }
  if (res.status === 401) return reply(401, { message: "NOT_SIGNED_IN" });
  if (!res.ok) return reply(502, { message: "DATABASE_ERROR" });
  const rows = await res.json();
  if (!rows.length) return reply(404, { message: "NOT_FOUND" }); // missing, or you are not staff
  const b = rows[0];

  // 2. Only confirmed bookings, only with an email, only once
  if (b.status !== "confirmed") return reply(409, { message: "NOT_CONFIRMED" });
  if (!b.email) return reply(422, { message: "NO_EMAIL" });
  if (b.confirmation_sent_at && !input.resend) return reply(200, { sent: false, already: true });

  // 3. Send it with Resend
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) return reply(500, { message: "NOT_CONFIGURED" });
  const salon = Deno.env.get("SALON_NAME") || "Salon Booking";
  const siteUrl = Deno.env.get("SITE_URL") || "https://ymanej-ux.github.io/salon-booking/";
  // Was a deposit paid? If this cannot be read (no payments table yet), send the email without it.
  let deposit = 0;
  try {
    const paid = await fetch(base + "/rest/v1/payments?booking_id=eq." + id + "&status=eq.paid&select=status,amount_centavos", { headers: asOwner });
    if (paid.ok) deposit = (await paid.json()).filter((p) => p.status === "paid").reduce((sum, p) => sum + p.amount_centavos, 0) / 100;
  } catch {
    // keep 0
  }
  const mail = buildEmail(b, salon, siteUrl, deposit);
  let sent;
  try {
    sent = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: Deno.env.get("FROM_EMAIL") || "Salon Booking <onboarding@resend.dev>",
        to: [b.email],
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      }),
    });
  } catch {
    return reply(502, { message: "EMAIL_FAILED" });
  }
  if (!sent.ok) return reply(502, { message: "EMAIL_FAILED", status: sent.status });

  // 4. Remember that it was sent (if this fails, the email still went out)
  await fetch(base + "/rest/v1/bookings?id=eq." + id, {
    method: "PATCH",
    headers: { ...asOwner, Prefer: "return=minimal" },
    body: JSON.stringify({ confirmation_sent_at: new Date().toISOString() }),
  }).catch(() => {});

  return reply(200, { sent: true });
});
