// Run:  npm test   (checks which time slots the booking page shows)
import { readFileSync } from "node:fs";

// slots.js is a plain browser script, so load it as text and pull the function out
const source = readFileSync(new URL("../slots.js", import.meta.url), "utf8");
const { slotStates, localPhone } = new Function(source + "; return { slotStates, localPhone };")();
const commonSource = readFileSync(new URL("../common.js", import.meta.url), "utf8");
const { manilaNow, rangeMin, toMinutes } = new Function(commonSource + "; return { manilaNow, rangeMin, toMinutes };")();

let pass = 0, fail = 0;
function check(name, ok, extra = "") {
  console.log((ok ? "✅ " : "❌ ") + name + (ok ? "" : "  " + extra));
  ok ? pass++ : fail++;
}
const states = (slots) => slots.map((s) => s.state[0]).join(""); // f = free, t = taken, p = past
const startsOf = (slots, state) => slots.filter((s) => s.state === state).map((s) => s.start);

const TODAY = "2026-12-22", LATER = "2026-12-23";

// Haircut = 45 min on an empty day: starts every 30 minutes, and every slot must end by 7:00 PM
let day = slotStates(45, [], LATER, TODAY, 0);
check("first slot is 9:00 AM", day[0].start === 540);
check("a 45-min service may start at 6:00 PM (ends 6:45)", day.some((s) => s.start === 1080));
check("no slot ends after 7:00 PM (closing time)", !day.some((s) => s.end > 1140), JSON.stringify(day.at(-1)));
check("the last 45-min slot starts at 6:00 PM", day.at(-1).start === 1080, JSON.stringify(day.at(-1)));
check("all slots free on an empty day", day.every((s) => s.state === "free"));
check("slots are 30 minutes apart", day.every((s, i) => i === 0 || s.start - day[i - 1].start === 30));

day = slotStates(180, [], LATER, TODAY, 0); // Rebond, 3 hours
check("a 3-hour service must start by 4:00 PM", day.at(-1).start === 960 && day.at(-1).end === 1140, JSON.stringify(day.at(-1)));

// An existing booking 10:00-10:45 (600-645)
day = slotStates(45, [[600, 645]], LATER, TODAY, 0);
check("a booked time is shown as taken", day.find((s) => s.start === 600).state === "taken");
check("a slot that starts INSIDE a booking is taken (10:30)", day.find((s) => s.start === 630).state === "taken");
check("a slot that runs INTO a booking is taken (9:30-10:15)", day.find((s) => s.start === 570).state === "taken");
check("9:00-9:45 is free (ends before it starts)", day.find((s) => s.start === 540).state === "free");
check("11:00 is free (right after)", day.find((s) => s.start === 660).state === "free");
check("10:45 would be free, but starts are only every 30 min", !day.some((s) => s.start === 645));

day = slotStates(120, [[600, 645]], LATER, TODAY, 0); // Hair color 2h: 9:00-11:00 runs into it
check("a long service that wraps around a booking is taken", day.find((s) => s.start === 540).state === "taken");
check("a long service starting at 11:00, after the booking, is free", day.find((s) => s.start === 660).state === "free");

// Today: slots already started are past
day = slotStates(45, [], TODAY, TODAY, 12 * 60 + 10); // it is 12:10 PM
check("earlier today is past", startsOf(day, "past").every((s) => s <= 12 * 60 + 10) && startsOf(day, "past").includes(720));
check("12:30 PM today is still free", day.find((s) => s.start === 750).state === "free");
check("exactly the current minute counts as past (same as the database)", slotStates(45, [], TODAY, TODAY, 600).find((s) => s.start === 600).state === "past");
check("a past date is all past", slotStates(45, [], "2026-12-21", TODAY, 0).every((s) => s.state === "past"));
check("a future date has no past slots", !states(slotStates(45, [], LATER, TODAY, 1000)).includes("p"));

// Helpers
check("toMinutes('10:45:00') = 645", toMinutes("10:45:00") === 645);
check("rangeMin shows 10:00 AM – 10:45 AM", rangeMin(600, 645) === "10:00 AM – 10:45 AM", rangeMin(600, 645));
check("rangeMin handles noon and 7 PM", rangeMin(720, 1140) === "12:00 PM – 7:00 PM", rangeMin(720, 1140));
const n = manilaNow();
check("manilaNow gives a date, minutes and a last day 14 days ahead",
  /^\d{4}-\d\d-\d\d$/.test(n.date) && n.minutes >= 0 && n.minutes < 1440 &&
  Math.round((Date.parse(n.lastDate) - Date.parse(n.date)) / 86400000) === 14, JSON.stringify(n));

check("+63 phone number becomes 09...", localPhone("+63 917 123 4567") === "09171234567");
check("63 without + becomes 09...", localPhone("639171234567") === "09171234567");
check("number without the first 0 gets it", localPhone("9171234567") === "09171234567");
check("a normal or wrong number is left as typed", localPhone("0917 123 4567") === "0917 123 4567" && localPhone("12345") === "12345");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
