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
  "id,booking_code,customer_name,contact_number,email,booking_date,start_time,end_time,status,services(name,price),stylists(name)";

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
  item.append(title, who);

  const actions = document.createElement("div");
  actions.className = "actions";
  if (b.status === "pending") actions.append(button("Confirm", "button-primary", () => confirmBooking(b)));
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
  } catch (error) {
    if (!sessionEnded(error)) say(failText);
  }
}

function confirmBooking(b) {
  return changeBooking(b, "eq.pending", { status: "confirmed", confirmed_at: new Date().toISOString() }, "Could not confirm. Please try again.");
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

$("date").value = manilaNow().date;
$("date").addEventListener("change", loadBookings);
$("refresh").addEventListener("click", loadBookings);
$("sign-out").addEventListener("click", () => signOut(""));
show();
if (token) loadBookings();
