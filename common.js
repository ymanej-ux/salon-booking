"use strict";
// Shared by the booking page and the staff page
const $ = (id) => document.getElementById(id);

async function api(path, { method = "GET", body, token, headers = {} } = {}) {
  const res = await fetch(SUPABASE_URL + path, {
    method,
    headers: {
      apikey: SUPABASE_KEY,
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // not JSON: keep null
  }
  if (!res.ok) {
    const error = new Error((data && (data.message || data.error_code)) || "request failed");
    error.status = res.status;
    throw error;
  }
  return data;
}

function dateString(d) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

// 13 -> "1:00 PM", 13.5 -> "1:30 PM"
function clock(hours) {
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  return (h % 12 || 12) + ":" + String(m).padStart(2, "0") + (h < 12 ? " AM" : " PM");
}

function rangeLabel(start, end) {
  return clock(start) + " – " + clock(end);
}

// "13:30:00" (from the database) -> 13.5
function toHours(time) {
  const [h, m] = time.split(":").map(Number);
  return h + m / 60;
}

// "13:30:00" (from the database) -> 810 minutes since midnight
function toMinutes(time) {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

// 810 -> "1:30 PM" and 810, 855 -> "1:30 PM – 2:15 PM"
function clockMin(minutes) {
  return clock(minutes / 60);
}
function rangeMin(start, end) {
  return clockMin(start) + " – " + clockMin(end);
}

// The salon works on Philippine time, whatever the clock of the customer's phone says.
// Returns today's date ("2026-12-22"), the minutes since midnight, and the last day we accept (14 days ahead).
function manilaNow() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date());
  const get = (type) => parts.find((p) => p.type === type).value;
  const date = get("year") + "-" + get("month") + "-" + get("day");
  const last = new Date(Date.UTC(Number(get("year")), Number(get("month")) - 1, Number(get("day")) + 14));
  return { date, minutes: (Number(get("hour")) % 24) * 60 + Number(get("minute")), lastDate: last.toISOString().slice(0, 10) };
}
