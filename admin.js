"use strict";

// The sign-in is kept only while this tab is open (safer on a shared counter PC)
let token = sessionStorage.getItem("staff-token");
let listRequest = 0;

const STATUS_TEXT = {
  pending: "Waiting for confirmation",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
  completed: "Done",
  no_show: "Missed",
};

// Everything we show about a booking, including the names from the other two tables
const FIELDS =
  "id,booking_code,customer_name,contact_number,email,booking_date,start_time,end_time,status,confirmation_sent_at,services(name,price),stylists(name)" +
  (DEPOSIT_ENABLED ? ",payments(status,amount_centavos)" : "");

// What the email function can answer (error codes) -> words for the owner
const EMAIL_ERRORS = {
  NOT_CONFIGURED: "The email is not set up yet (the Resend key is missing in Supabase).",
  EMAIL_FAILED: "The email service refused to send it. Check the Resend settings, then try again.",
  NO_EMAIL: "This customer gave no email address.",
  NOT_FOUND: "The email service could not find this booking.",
  "Requested function was not found": "The email function is not installed in Supabase yet.",
};

function say(text) {
  $("message").textContent = text;
}

function show() {
  $("login-section").hidden = !!token;
  $("list-section").hidden = !token;
}

function signOut(text) {
  token = null;
  sessionStorage.removeItem("staff-token");
  $("bookings").replaceChildren();
  $("pending").replaceChildren();
  show();
  say(text);
}

function sessionEnded(error) {
  if (error.status === 401) {
    signOut("Please sign in again.");
    return true;
  }
  return false;
}

async function loadBookings() {
  const request = ++listRequest;
  try {
    const day = await api(
      "/rest/v1/bookings?select=" + FIELDS + "&booking_date=eq." + encodeURIComponent($("date").value) + "&order=start_time,stylist_id",
      { token },
    );
    const pending = await api(
      "/rest/v1/bookings?select=" + FIELDS + "&status=eq.pending&booking_date=gte." + manilaNow().date + "&order=booking_date,start_time",
      { token },
    );
    if (request !== listRequest) return; // an older, slower answer: ignore it
    $("pending").replaceChildren(...pending.map((b) => bookingItem(b, true)));
    $("pending-empty").hidden = pending.length > 0;
    $("bookings").replaceChildren(...day.map((b) => bookingItem(b, false)));
    $("day-empty").hidden = day.length > 0;
    say("");
  } catch (error) {
    if (!sessionEnded(error)) say(error instanceof TypeError ? "No internet." : "Could not load the bookings.");
  }
}

function prettyDate(date) {
  return new Date(date + "T00:00").toLocaleDateString("en-PH", { weekday: "short", month: "short", day: "numeric" });
}

function timeOf(b) {
  return rangeMin(toMinutes(b.start_time), toMinutes(b.end_time));
}

function button(text, className, onClick) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "button " + className;
  el.textContent = text;
  el.addEventListener("click", onClick);
  return el;
}

function bookingItem(b, withDate) {
  const item = document.createElement("li");

  const title = document.createElement("p");
  title.textContent = (withDate ? prettyDate(b.booking_date) + " · " : "") + timeOf(b) + " · " + b.services.name + " with " + b.stylists.name + " ";
  const badge = document.createElement("span");
  badge.className = "badge badge-" + b.status;
  badge.textContent = STATUS_TEXT[b.status] || b.status;
  title.append(badge);

  const who = document.createElement("p");
  who.textContent = b.customer_name + " · " + b.contact_number + (b.email ? " · " + b.email : "") + " · ₱" + Number(b.services.price) + " · " + b.booking_code;
  const paid = (b.payments || []).filter((p) => p.status === "paid").reduce((sum, p) => sum + p.amount_centavos, 0);
  if (paid) {
    who.textContent += " · Deposit paid ₱" + paid / 100 + (b.status === "cancelled" ? " (cancelled: check if you must refund)" : "");
  }
  item.append(title, who);

  const actions = document.createElement("div");
  actions.className = "actions";
  if (b.status === "pending") actions.append(button("Confirm", "button-primary", () => confirmBooking(b)));
  if (b.status === "confirmed" && b.email && !b.confirmation_sent_at) {
    actions.append(button("Send confirmation email", "", () => emailCustomer(b, false)));
  }
  if (b.status === "confirmed" && b.confirmation_sent_at) {
    const sent = document.createElement("span");
    sent.className = "muted";
    sent.textContent = "Email sent";
    actions.append(sent);
  }
  if (b.status === "pending" || b.status === "confirmed") actions.append(button("Cancel booking", "button-danger", () => cancelBooking(b)));
  if (actions.children.length) item.append(actions);
  return item;
}

// Change one booking, but ONLY if it is still in the status we saw. If the customer cancelled a moment
// ago, nothing changes and we say so (instead of confirming a booking that no longer exists).
async function changeBooking(b, onlyIf, changes, failText) {
  try {
    const rows = await api("/rest/v1/bookings?id=eq." + b.id + "&status=" + onlyIf, {
      method: "PATCH",
      token,
      headers: { Prefer: "return=representation" },
      body: { ...changes, updated_at: new Date().toISOString() },
    });
    await loadBookings(); // refresh first: it clears the message line when it works
    if (!rows.length) say("This booking was already changed (maybe the customer cancelled). The list is updated.");
    return rows.length > 0;
  } catch (error) {
    if (!sessionEnded(error)) say(failText);
    return false;
  }
}

async function confirmBooking(b) {
  const changed = await changeBooking(b, "eq.pending", { status: "confirmed", confirmed_at: new Date().toISOString() }, "Could not confirm. Please try again.");
  if (changed) await emailCustomer(b, false);
}

// Ask the Edge Function to email the customer. The booking is already confirmed at this point,
// so if the email fails the owner can press "Send confirmation email" later.
async function emailCustomer(b, resend) {
  if (!b.email) {
    say("Confirmed. This customer gave no email address, so no message was sent.");
    return;
  }
  say("Sending the confirmation email…");
  let text;
  try {
    const result = await api("/functions/v1/send-confirmation", { method: "POST", token, body: { booking_id: b.id, resend } });
    text = result.already ? "The confirmation email was already sent." : "Confirmed. Email sent to " + b.email + ".";
  } catch (error) {
    if (sessionEnded(error)) return;
    text =
      error instanceof TypeError
        ? "Confirmed, but there is no internet for the email. Press “Send confirmation email” later."
        : "Confirmed, but the email was not sent. " + (EMAIL_ERRORS[error.message] || "Press “Send confirmation email” to try again.");
  }
  await loadBookings();
  say(text);
}

function cancelBooking(b) {
  if (!window.confirm("Cancel the booking of " + b.customer_name + " at " + timeOf(b) + "?")) return;
  return changeBooking(
    b,
    "in.(pending,confirmed)",
    { status: "cancelled", cancelled_at: new Date().toISOString(), cancellation_source: "staff" },
    "Could not cancel. Please try again.",
  );
}

$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  say("Signing in…");
  try {
    const data = await api("/auth/v1/token?grant_type=password", {
      method: "POST",
      body: { email: $("email").value.trim(), password: $("password").value },
    });
    // Is this person on the salon's staff list? (A customer account would see nothing at all.)
    const staff = await api("/rest/v1/salon_staff?select=user_id", { token: data.access_token });
    $("password").value = "";
    if (!staff.length) {
      say("This account is not on the salon staff list. Ask the owner to add it.");
      return;
    }
    token = data.access_token;
    sessionStorage.setItem("staff-token", token);
    say("");
    show();
    loadBookings();
  } catch (error) {
    say(error instanceof TypeError ? "No internet." : "Could not sign in. Check your email and password.");
  }
});

// Another website could show this page inside a hidden frame and trick the owner into clicking.
// GitHub Pages cannot send the header that forbids it, so the page hides itself.
if (window.top !== window.self) {
  document.body.textContent = "Open this page directly, not inside another website.";
  throw new Error("framed");
}

$("date").value = manilaNow().date;
$("date").addEventListener("change", loadBookings);
$("refresh").addEventListener("click", loadBookings);
$("sign-out").addEventListener("click", () => signOut(""));
show();
if (token) loadBookings();
