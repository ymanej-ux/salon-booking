"use strict";

let services = [];
let stylists = [];
let slotRequest = 0; // to ignore an old, slow answer

// What the database says (error codes) -> what a customer can understand
const MESSAGES = {
  SLOT_TAKEN: "Sorry, someone just booked that time. Please choose another.",
  BAD_NAME: "Please type your name only (2 to 60 letters, no web links).",
  BAD_PHONE: "Please type a mobile number like 09171234567.",
  BAD_TIME: "That time is no longer available. Please choose another.",
  BAD_EMAIL: "Please check your email address, or leave it empty.",
  BAD_SERVICE: "That service is not available. Please choose another.",
  BAD_STYLIST: "That stylist is not available. Please choose another.",
  TOO_MANY: "This number already has 3 upcoming bookings.",
  TOO_MANY_HERE: "Too many bookings from this connection today. Please call or visit the salon.",
  BUSY: "We are getting too many bookings right now. Please try again in an hour.",
};

const STATUS_TEXT = {
  pending: "Waiting for the salon to confirm",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
  completed: "Done",
  no_show: "Missed",
};

// Which box to put the cursor in when the database says it is wrong
const FIELD_FOR = { BAD_NAME: "name", BAD_PHONE: "phone", BAD_EMAIL: "email" };

// ---- Remember the form in this tab, so the Back button or a reload does not wipe it ----
// sessionStorage is erased when the tab is closed.
const DRAFT_KEY = "booking-draft"; // what the customer is typing
const DONE_KEY = "booking-done"; // the last "Request sent!" with the booking code

function remember(key, value) {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch {
    // storage is blocked: the page still works
  }
}

function recall(key) {
  try {
    return JSON.parse(sessionStorage.getItem(key));
  } catch {
    return null; // blocked or damaged
  }
}

function saveDraft() {
  const slot = document.querySelector('input[name="slot"]:checked');
  remember(DRAFT_KEY, {
    service: $("service").value,
    stylist: $("stylist").value,
    date: $("date").value,
    slot: slot ? slot.value : "",
    name: $("name").value,
    phone: $("phone").value,
    email: $("email").value,
  });
}

// Put the choices back, after the services and stylists have loaded
function restoreChoices(draft) {
  if (!draft) return;
  for (const id of ["service", "stylist"]) {
    if ([...$(id).options].some((o) => o.value === draft[id])) $(id).value = draft[id];
  }
  if (draft.date >= $("date").min && draft.date <= $("date").max) $("date").value = draft.date;
}

function restoreSlot(draft) {
  const slot = [...document.querySelectorAll('input[name="slot"]')].find((s) => draft && s.value === draft.slot);
  if (slot && !slot.disabled) slot.checked = true;
  showSummary();
}

function messageFor(error) {
  if (error instanceof TypeError) return "No internet. Please try again.";
  return MESSAGES[error.message] || "Something went wrong. Please try again.";
}

// ---- Online deposit ----
// The page never decides that something is paid: it only asks the database, which the webhook fills in.
const PAY_MESSAGES = {
  ALREADY_PAID: "The deposit for this booking is already paid.",
  PROCESSING: "Your payment is still being confirmed. Please check again in a minute.",
  NOT_PAYABLE: "This booking cannot be paid online.",
};

// Show (or hide) a "Pay the deposit" button for one booking
function offerDeposit(box, code, phone) {
  $(box + "-note").textContent = "";
  $(box).hidden = !DEPOSIT_ENABLED || !code;
  $(box + "-button").onclick = async () => {
    const button = $(box + "-button");
    button.disabled = true;
    $(box + "-note").textContent = "";
    try {
      const result = await api("/functions/v1/create-deposit", { method: "POST", body: { code, phone } });
      // Remembered only in this tab, so we can show the status when Maya sends the customer back
      sessionStorage.setItem("deposit-booking", JSON.stringify({ code, phone }));
      window.location.assign(result.url);
    } catch (error) {
      $(box + "-note").textContent = PAY_MESSAGES[error.message] || "Could not open the payment page. Please try again. You can also pay at the salon.";
    } finally {
      button.disabled = false;
    }
  };
}

function paidText(centavos) {
  return "Deposit paid: ₱" + centavos / 100 + ".";
}

function depositStatus(code, phone) {
  return api("/rest/v1/rpc/deposit_status", { method: "POST", body: { p_code: code, p_phone: phone } });
}

// The customer came back from Maya (?deposit=success or ?deposit=cancelled)
async function backFromPayment() {
  const came = new URLSearchParams(window.location.search).get("deposit");
  if (!DEPOSIT_ENABLED || (came !== "success" && came !== "cancelled")) return;
  window.history.replaceState(null, "", window.location.pathname);
  const banner = $("deposit-banner");
  let saved = null;
  try {
    saved = JSON.parse(sessionStorage.getItem("deposit-booking"));
  } catch {
    // damaged value: treat as nothing saved
  }
  if (!saved) {
    banner.textContent = "To see your payment, open “Check or cancel my booking” below.";
    return;
  }
  $("lookup-card").open = true;
  $("code").value = saved.code;
  $("lookup-phone").value = saved.phone;
  banner.textContent = came === "success" ? "Checking your payment…" : "The payment was not finished. You can try again below.";

  // The webhook may arrive a few seconds after the customer, so we ask a few times
  const tries = came === "success" ? 6 : 1;
  for (let i = 0; i < tries; i++) {
    try {
      const centavos = await depositStatus(saved.code, saved.phone);
      if (centavos > 0) {
        banner.textContent = paidText(centavos) + " Booking code " + saved.code + ".";
        return;
      }
    } catch {
      // try again
    }
    if (i < tries - 1) await new Promise((done) => setTimeout(done, 3000));
  }
  if (came === "success") {
    banner.textContent = "We have not received the confirmation yet. Do not pay again now. Check your booking below in a few minutes.";
  } else {
    offerDeposit("lookup-pay", saved.code, saved.phone);
  }
}

function chosenService() {
  return services.find((s) => String(s.id) === $("service").value);
}

function chosenStylist() {
  return stylists.find((s) => String(s.id) === $("stylist").value);
}

function prettyDate(date) {
  return new Date(date + "T00:00").toLocaleDateString("en-PH", { weekday: "short", month: "short", day: "numeric" });
}

async function showSlots() {
  const request = ++slotRequest;
  const service = chosenService();
  const stylist = chosenStylist();
  const date = $("date").value;
  $("slots").replaceChildren();
  $("full-note").hidden = true;
  showSummary();
  if (!service || !stylist || !date) return;

  try {
    const taken = await api("/rest/v1/rpc/taken_slots", { method: "POST", body: { p_stylist: stylist.id, p_date: date } });
    if (request !== slotRequest) return;
    const busy = taken.map((t) => [toMinutes(t.start_time), toMinutes(t.end_time)]);
    const now = manilaNow();
    const slots = slotStates(service.minutes, busy, date, now.date, now.minutes).filter((s) => s.state !== "past");

    for (const slot of slots) {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "slot";
      input.value = slot.start;
      input.disabled = slot.state !== "free";
      const text = document.createElement("span");
      text.textContent = rangeMin(slot.start, slot.end) + (slot.state === "taken" ? " (taken)" : "");
      if (slot.state === "taken") label.className = "full";
      label.append(input, text);
      $("slots").append(label);
    }
    $("full-note").hidden = slots.some((s) => s.state === "free");
    $("page-error").textContent = "";
  } catch (error) {
    if (request === slotRequest) $("page-error").textContent = messageFor(error);
  }
}

// One line that repeats the choice and the price, before the customer presses the button
function showSummary() {
  const slot = document.querySelector('input[name="slot"]:checked');
  const service = chosenService();
  const stylist = chosenStylist();
  if (!slot || !service || !stylist) {
    $("summary").textContent = "Choose a start time.";
    return;
  }
  const start = Number(slot.value);
  $("summary").textContent =
    service.name + " with " + stylist.name + " · " + prettyDate($("date").value) + " · " +
    rangeMin(start, start + service.minutes) + " · ₱" + Number(service.price) + " at the salon";
}

$("slots").addEventListener("change", showSummary);
$("service").addEventListener("change", showSlots);
$("stylist").addEventListener("change", showSlots);
$("date").addEventListener("change", showSlots);
// Any new choice or typing: remove the old red message and save the form
$("book-form").addEventListener("input", () => {
  $("book-error").textContent = "";
  saveDraft();
});

$("book-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  // The last "Request sent!" stays on screen until a new booking works, so the code is not lost
  $("book-error").textContent = "";
  const slot = document.querySelector('input[name="slot"]:checked');
  if (!slot) {
    $("book-error").textContent = "Please choose a time.";
    return;
  }
  const service = chosenService();
  const stylist = chosenStylist();
  const button = $("book-button");
  button.disabled = true;
  const phone = localPhone($("phone").value);
  try {
    const code = await api("/rest/v1/rpc/create_booking", {
      method: "POST",
      body: {
        p_service: service.id,
        p_stylist: stylist.id,
        p_date: $("date").value,
        p_start: Number(slot.value),
        p_name: $("name").value,
        p_phone: phone,
        p_email: $("email").value,
      },
    });
    const start = Number(slot.value);
    $("book-result").textContent =
      "Request sent! " + service.name + " with " + stylist.name + ", " + prettyDate($("date").value) + ", " +
      rangeMin(start, start + service.minutes) + ". Your booking code is " + code +
      ". Save it: you need it to check or cancel. The salon will confirm your booking" +
      ($("email").value.trim() ? " and email you." : ".");
    offerDeposit("book-pay", code, phone);
    remember(DONE_KEY, { text: $("book-result").textContent, code, phone });
    remember(DRAFT_KEY, null);
    await showSlots();
  } catch (error) {
    $("book-error").textContent = messageFor(error);
    if (FIELD_FOR[error.message]) $(FIELD_FOR[error.message]).focus();
    if (error.message === "SLOT_TAKEN" || error.message === "BAD_TIME") await showSlots();
  } finally {
    button.disabled = false;
  }
});

// Check my booking (needs the booking code AND the phone number)
$("lookup-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  offerDeposit("lookup-pay", null);
  const code = $("code").value.trim();
  const phone = localPhone($("lookup-phone").value.trim());
  if (!code || !phone) {
    $("lookup-result").textContent = "Please type your booking code and mobile number.";
    return;
  }
  try {
    const rows = await api("/rest/v1/rpc/get_booking", { method: "POST", body: { p_code: code, p_phone: phone } });
    if (!rows.length) {
      $("lookup-result").textContent = "No booking matches that code and number.";
      return;
    }
    const b = rows[0];
    $("lookup-result").textContent =
      b.service_name + " with " + b.stylist_name + ", " + prettyDate(b.booking_date) + ", " +
      rangeMin(toMinutes(b.start_time), toMinutes(b.end_time)) + ". Status: " + (STATUS_TEXT[b.status] || b.status) + ".";
    if (!DEPOSIT_ENABLED) return;
    const centavos = await depositStatus(code, phone);
    if (centavos > 0) $("lookup-result").textContent += " " + paidText(centavos);
    else if (b.status === "pending" || b.status === "confirmed") offerDeposit("lookup-pay", code, phone);
  } catch (error) {
    $("lookup-result").textContent = messageFor(error);
  }
});

$("cancel-button").addEventListener("click", async () => {
  const code = $("code").value.trim();
  const phone = localPhone($("lookup-phone").value.trim());
  if (!code || !phone) {
    $("lookup-result").textContent = "Please type your booking code and mobile number.";
    return;
  }
  if (!window.confirm("Cancel this booking?")) return;
  offerDeposit("lookup-pay", null);
  try {
    const done = await api("/rest/v1/rpc/cancel_booking", { method: "POST", body: { p_code: code, p_phone: phone } });
    $("lookup-result").textContent = done
      ? "Your booking is cancelled." + (DEPOSIT_ENABLED ? " If you paid a deposit, please contact the salon about it." : "")
      : "No upcoming booking matches that code and number.";
    if (done && recall(DONE_KEY)?.code === code.toUpperCase()) {
      remember(DONE_KEY, null);
      $("book-result").textContent = "";
      offerDeposit("book-pay", null);
    }
    if (done) await showSlots();
  } catch (error) {
    $("lookup-result").textContent = messageFor(error);
  }
});

async function start() {
  const draft = recall(DRAFT_KEY);
  const done = recall(DONE_KEY);
  if (done) {
    $("book-result").textContent = done.text;
    offerDeposit("book-pay", done.code, done.phone);
  }
  for (const id of ["name", "phone", "email"]) if (draft?.[id]) $(id).value = draft[id];
  const now = manilaNow();
  $("date").value = $("date").min = now.date;
  $("date").max = now.lastDate;
  try {
    services = await api("/rest/v1/services?select=id,name,minutes,price&status=eq.active&order=display_order");
    stylists = await api("/rest/v1/stylists?select=id,name&status=eq.active&order=display_order");
    $("service").replaceChildren(...services.map((s) => new Option(s.name + " · " + s.minutes + " min · ₱" + Number(s.price), s.id)));
    $("stylist").replaceChildren(...stylists.map((s) => new Option(s.name, s.id)));
    restoreChoices(draft);
    await showSlots();
    restoreSlot(draft);
  } catch (error) {
    $("page-error").textContent = "Could not load the services. " + messageFor(error);
  }
}

start();
backFromPayment();
