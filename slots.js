"use strict";
// The rules for the time slots, with no page and no internet in them, so they are easy to test.
// The database enforces the same rules (supabase-setup.sql); this file only decides what to SHOW.
// Times are "minutes since midnight": 9:00 AM = 540, 7:00 PM = 1140.
const OPEN_MIN = 540;
const CLOSE_MIN = 1140;
const STEP_MIN = 30;

// Customers (and phone autofill) often write +63 917... or leave out the 0. The database wants 09XXXXXXXXX.
// Anything else is returned unchanged, so the database can refuse it.
function localPhone(text) {
  const digits = text.replace(/[^0-9]/g, "");
  if (/^639[0-9]{9}$/.test(digits)) return "0" + digits.slice(2);
  if (/^9[0-9]{9}$/.test(digits)) return "0" + digits;
  return text;
}

// serviceMinutes: how long the service takes
// busy:           [[start, end], ...] the bookings that already exist for this stylist and day
// date, today:    "2026-12-22" style text (same format, so they compare correctly)
// nowMinutes:     minutes since midnight, right now (Philippine time)
// Returns a list of { start, end, state } where state is "free", "taken" or "past".
function slotStates(serviceMinutes, busy, date, today, nowMinutes) {
  const slots = [];
  for (let start = OPEN_MIN; start + serviceMinutes <= CLOSE_MIN; start += STEP_MIN) {
    const end = start + serviceMinutes;
    let state = "free";
    if (date < today || (date === today && start <= nowMinutes)) {
      state = "past";
    } else if (busy.some(([s, e]) => start < e && end > s)) {
      state = "taken"; // any overlap counts, just like the database rule
    }
    slots.push({ start, end, state });
  }
  return slots;
}
