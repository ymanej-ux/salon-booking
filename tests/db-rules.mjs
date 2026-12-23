import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { readFileSync } from "node:fs";

// Run:  npm test   (checks the database rules in supabase-setup.sql on a small local Postgres)
const sqlFile = process.argv[2] ?? new URL("../supabase-setup.sql", import.meta.url);
const db = new PGlite({ extensions: { btree_gist } });

// --- Pretend to be Supabase: roles, the auth schema and auth.uid() ---
await db.exec(`
  create schema extensions;
  create schema auth;
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  grant usage on schema public to anon, authenticated, service_role;
  -- like Supabase: every new function is given to everyone unless the SQL file takes it back
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant select on tables to service_role;
  grant usage on schema extensions to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
`);

const setup = readFileSync(sqlFile, "utf8");
await db.exec(setup);
await db.exec(setup); // run it twice: must not fail

let pass = 0, fail = 0;
function check(name, ok, extra = "") {
  console.log((ok ? "✅ " : "❌ ") + name + (ok ? "" : "  " + extra));
  ok ? pass++ : fail++;
}
async function asRole(role, uid = "") {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); ${role ? "set role " + role : ""}`);
}
// true when a write is refused, or changes no rows
async function nothing(sql, params = []) {
  try { return (await db.query(sql, params)).rows.length === 0; } catch (e) { return /permission denied/.test(e.message); }
}
async function errorOf(sql, params = []) {
  try { await db.query(sql, params); return null; } catch (e) { return String(e.message); }
}

const day = (await db.query(`select ((now() at time zone 'Asia/Manila')::date + 1)::text d`)).rows[0].d;
const book = (svc, sty, start, name = "Maria Santos", phone = "09171234567", date = day) =>
  db.query(`select public.create_booking($1,$2,$3::date,$4,$5,$6,$7) code`, [svc, sty, date, start, name, phone, "m@example.com"]);

// --- Sample data ---
await asRole("");
check("sample data: 4 services, 3 stylists",
  (await db.query(`select (select count(*) from services)::int s, (select count(*) from stylists)::int t`)).rows[0].s === 4 &&
  (await db.query(`select count(*)::int c from stylists`)).rows[0].c === 3);

// --- Customer (anon) books ---
await asRole("anon");
const first = await book(1, 1, 600); // Haircut 45 min, Ana, 10:00-10:45
const code1 = first.rows[0].code;
check("customer can book a free slot", /^SB-[0-9A-F]{8}$/.test(code1), code1);

check("SAME slot again is refused (SLOT_TAKEN)", (await errorOf(`select public.create_booking(1,1,$1::date,600,'Juan Cruz','09181234567',null)`, [day]))?.includes("SLOT_TAKEN"));
check("OVERLAPPING slot 10:30 is refused (SLOT_TAKEN)", (await errorOf(`select public.create_booking(1,1,$1::date,630,'Juan Cruz','09181234567',null)`, [day]))?.includes("SLOT_TAKEN"));
check("a long service that runs INTO it is refused (9:30 Hair color 2h)", (await errorOf(`select public.create_booking(3,1,$1::date,570,'Juan Cruz','09181234567',null)`, [day]))?.includes("SLOT_TAKEN"));
check("back-to-back slot 10:45 is not allowed (not a 30-min step)", (await errorOf(`select public.create_booking(1,1,$1::date,645,'Juan Cruz','09181234567',null)`, [day]))?.includes("BAD_TIME"));
check("right after it, 11:00, is allowed", !(await errorOf(`select public.create_booking(1,1,$1::date,660,'Juan Cruz','09181234567',null)`, [day])));
check("another stylist, same time, is allowed", !(await errorOf(`select public.create_booking(1,2,$1::date,600,'Pedro Reyes','09191234567',null)`, [day])));

// --- Rules ---
check("too early (8:30) refused", (await errorOf(`select public.create_booking(1,3,$1::date,510,'Ana Lopez','09201234567',null)`, [day]))?.includes("BAD_TIME"));
check("too late (ends after 7 PM) refused", (await errorOf(`select public.create_booking(4,3,$1::date,1020,'Ana Lopez','09201234567',null)`, [day]))?.includes("BAD_TIME"));
check("in the past refused", (await errorOf(`select public.create_booking(1,3,(now() at time zone 'Asia/Manila')::date - 1,600,'Ana Lopez','09201234567',null)`))?.includes("BAD_TIME"));
check("more than 14 days ahead refused", (await errorOf(`select public.create_booking(1,3,(now() at time zone 'Asia/Manila')::date + 20,600,'Ana Lopez','09201234567',null)`))?.includes("BAD_TIME"));
check("bad phone refused", (await errorOf(`select public.create_booking(1,3,$1::date,600,'Ana Lopez','12345',null)`, [day]))?.includes("BAD_PHONE"));
check("bad email refused", (await errorOf(`select public.create_booking(1,3,$1::date,600,'Ana Lopez','09201234567','nope')`, [day]))?.includes("BAD_EMAIL"));
check("unknown service refused", (await errorOf(`select public.create_booking(99,3,$1::date,600,'Ana Lopez','09201234567',null)`, [day]))?.includes("BAD_SERVICE"));
check("unknown stylist refused", (await errorOf(`select public.create_booking(1,99,$1::date,600,'Ana Lopez','09201234567',null)`, [day]))?.includes("BAD_STYLIST"));

await book(1, 3, 540, "Ana Lopez", "09201234567"); await book(1, 3, 600, "Ana Lopez", "09201234567"); await book(1, 3, 660, "Ana Lopez", "09201234567");
check("4th active booking by the same phone refused (TOO_MANY)", (await errorOf(`select public.create_booking(1,3,$1::date,720,'Ana Lopez','09201234567',null)`, [day]))?.includes("TOO_MANY"));

const taken = (await db.query(`select start_time::text s, end_time::text e from public.taken_slots(1, $1::date) order by 1`, [day])).rows;
check("taken_slots shows times only (no names)", taken.length === 2 && Object.keys(taken[0]).join() === "s,e", JSON.stringify(taken));

// --- Customer lookup and cancel ---
check("get_booking needs the right phone", (await db.query(`select * from public.get_booking($1,'09999999999')`, [code1])).rows.length === 0);
const mine = (await db.query(`select * from public.get_booking($1,'0917-123-4567')`, [code1])).rows;
check("get_booking works with code + phone", mine.length === 1 && mine[0].service_name === "Haircut" && mine[0].stylist_name === "Ana" && mine[0].status === "pending", JSON.stringify(mine));
check("cancel with wrong phone does nothing", (await db.query(`select public.cancel_booking($1,'09999999999') r`, [code1])).rows[0].r === false);

// --- Privacy: who can read bookings? ---
check("anon cannot read bookings (0 rows)", (await db.query(`select count(*)::int c from public.bookings`)).rows[0].c === 0);
check("anon cannot change bookings", (await nothing(`update public.bookings set status='confirmed' returning id`)));
check("anon cannot delete bookings", (await nothing(`delete from public.bookings returning id`)));
await asRole("");
const stranger = (await db.query(`insert into auth.users (email) values ('stranger@example.com') returning id`)).rows[0].id;
const owner = (await db.query(`insert into auth.users (email) values ('owner@example.com') returning id`)).rows[0].id;
await db.query(`insert into public.salon_staff (user_id) values ($1)`, [owner]);
await asRole("authenticated", stranger);
check("signed-in NON-staff sees 0 bookings", (await db.query(`select count(*)::int c from public.bookings`)).rows[0].c === 0);
check("signed-in NON-staff cannot confirm", (await nothing(`update public.bookings set status='confirmed' returning id`)));

// --- Owner: see, confirm, cancel ---
await asRole("authenticated", owner);
check("owner sees all bookings", (await db.query(`select count(*)::int c from public.bookings`)).rows[0].c === 6);
const conf = await db.query(`update public.bookings set status='confirmed', confirmed_at=now() where booking_code=$1 returning status`, [code1]);
check("owner can confirm", conf.rows.length === 1 && conf.rows[0].status === "confirmed");
await asRole("anon");
check("a CONFIRMED slot is still protected", (await errorOf(`select public.create_booking(1,1,$1::date,600,'Juan Cruz','09181234567',null)`, [day]))?.includes("SLOT_TAKEN"));
await asRole("authenticated", owner);
await db.query(`update public.bookings set status='cancelled', cancelled_at=now(), cancellation_source='staff' where booking_code=$1`, [code1]);
await asRole("anon");
check("after the owner cancels, the slot is free again", !(await errorOf(`select public.create_booking(1,1,$1::date,600,'Juan Cruz','09181234567',null)`, [day])));

// --- Customer cancels their own ---
const c2 = (await book(1, 2, 720, "Rosa Diaz", "09211234567")).rows[0].code;
check("customer cancels with code + phone", (await db.query(`select public.cancel_booking($1,'09211234567') r`, [c2])).rows[0].r === true);
check("cancelling twice returns false", (await db.query(`select public.cancel_booking($1,'09211234567') r`, [c2])).rows[0].r === false);
check("the cancelled slot can be booked again", !(await errorOf(`select public.create_booking(1,2,$1::date,720,'Lito Ramos','09221234567',null)`, [day])));

// --- Admin page: change a booking ONLY if it is still in the status the owner saw ---
await asRole("anon");
const c3 = (await book(2, 3, 780, "Mia Tan", "09231234567")).rows[0].code; // 1:00 PM, Carla
await db.query(`select public.cancel_booking($1,'09231234567')`, [c3]); // the customer cancels first
await asRole("authenticated", owner);
check("owner cannot CONFIRM a booking the customer already cancelled",
  (await nothing(`update public.bookings set status='confirmed' where booking_code=$1 and status='pending' returning id`, [c3])));
await asRole("anon");
const c4 = (await book(2, 3, 840, "Nina Go", "09241234567")).rows[0].code; // 2:00 PM, Carla
await asRole("authenticated", owner);
check("owner confirms a pending booking",
  (await db.query(`update public.bookings set status='confirmed', confirmed_at=now() where booking_code=$1 and status='pending' returning id`, [c4])).rows.length === 1);
check("confirming it a second time changes nothing",
  (await nothing(`update public.bookings set status='confirmed' where booking_code=$1 and status='pending' returning id`, [c4])));
check("owner can cancel a confirmed booking",
  (await db.query(`update public.bookings set status='cancelled', cancellation_source='staff' where booking_code=$1 and status in ('pending','confirmed') returning id`, [c4])).rows.length === 1);
check("the owner's list can join service and stylist names",
  (await db.query(`select b.booking_code, s.name service, t.name stylist from public.bookings b join public.services s on s.id=b.service_id join public.stylists t on t.id=b.stylist_id where b.booking_code=$1`, [c4])).rows[0]?.stylist === "Carla");

// --- Step 6: security ---
await asRole("anon");
const tryEmail = (email, phone) => errorOf(`select public.create_booking(1,3,$1::date,1020,'Zed Tan',$2,$3)`, [day, phone, email]);
check("email 'a@b' (no domain dot) refused", (await tryEmail("a@b", "09301111111"))?.includes("BAD_EMAIL"));
check("two emails in one field refused", (await tryEmail("a@b.com,c@d.com", "09301111112"))?.includes("BAD_EMAIL"));
check("email with a new line (header injection) refused", (await tryEmail("a@b.com\nBcc: x@y.com", "09301111113"))?.includes("BAD_EMAIL"));
check("email with a space refused", (await tryEmail("a b@c.com", "09301111114"))?.includes("BAD_EMAIL"));
check("email with angle brackets refused", (await tryEmail("<a@b.com>", "09301111115"))?.includes("BAD_EMAIL"));
check("a normal email with + and . is accepted", !(await tryEmail("maria.santos+salon@mail.example.com", "09301111116")));
check("a name with a new line refused",
  (await errorOf(`select public.create_booking(1,2,$1::date,1020,E'Zed\\nTan','09301111117',null)`, [day]))?.includes("BAD_NAME"));
check("a name with HTML is stored as plain text (escaped later in the email)",
  !(await errorOf(`select public.create_booking(1,2,$1::date,1020,'<b>Zed</b>','09301111118',null)`, [day])));

// Nobody can promote themselves, or edit the menu, through the public door
check("anon cannot add themselves to salon_staff", !!(await errorOf(`insert into public.salon_staff (user_id) values (gen_random_uuid())`)));
check("anon cannot add a service", !!(await errorOf(`insert into public.services (name, minutes) values ('Free haircut', 15)`)));
check("anon cannot add a stylist", !!(await errorOf(`insert into public.stylists (name) values ('Fake')`)));
check("anon cannot change a service price", (await nothing(`update public.services set price = 0 returning id`)));
check("anon cannot delete services", (await nothing(`delete from public.services returning id`)));
check("anon cannot insert a booking directly", !!(await errorOf(`insert into public.bookings (booking_code, customer_name, contact_number, service_id, stylist_id, booking_date, start_time, end_time) values ('SB-HACK0001','Hacker','09999999999',1,1,'2030-01-01','10:00','10:30')`)));
check("anon is not staff", (await db.query(`select public.is_staff() s`)).rows[0].s === false);
await asRole("authenticated", stranger);
check("a signed-in non-staff user cannot add themselves to salon_staff", !!(await errorOf(`insert into public.salon_staff (user_id) values ($1)`, [stranger])));
check("a signed-in non-staff user cannot add staff for someone else", !!(await errorOf(`insert into public.salon_staff (user_id) values ($1)`, [owner])));
check("a signed-in non-staff user cannot change services", (await nothing(`update public.services set price = 0 returning id`)));
check("a signed-in non-staff user is not staff", (await db.query(`select public.is_staff() s`)).rows[0].s === false);
check("a non-staff user sees nobody in salon_staff", (await db.query(`select count(*)::int c from public.salon_staff`)).rows[0].c === 0);
await asRole("authenticated", owner);
check("the owner is staff", (await db.query(`select public.is_staff() s`)).rows[0].s === true);
check("even the owner cannot delete bookings through the app (history is kept)", (await nothing(`delete from public.bookings returning id`)));
check("even the owner cannot add staff through the app (only in the dashboard)", !!(await errorOf(`insert into public.salon_staff (user_id) values ($1)`, [stranger])));

// --- Step 5: remembering that the confirmation email was sent ---
await asRole("anon");
check("customer cannot set confirmation_sent_at", (await nothing(`update public.bookings set confirmation_sent_at = now() returning id`)));
await asRole("authenticated", owner);
check("owner can set confirmation_sent_at",
  (await db.query(`update public.bookings set confirmation_sent_at = now() where booking_code=$1 returning confirmation_sent_at`, [c4])).rows[0]?.confirmation_sent_at != null);

// --- Step 7: deposit ---
await asRole("anon");
const d = (await book(1, 3, 900, "Dep Test", "09401111111")).rows[0].code;
const status = async (code, phone) => (await db.query(`select public.deposit_status($1,$2) r`, [code, phone])).rows[0].r;
check("deposit starts at 0", (await status(d, "09401111111")) === 0);
check("deposit_status needs the right phone", (await status(d, "09999999999")) === null);
check("a customer cannot mark a deposit as paid", !!(await errorOf(`select public.deposit_paid('ref_1','pay_1',10000,'gcash')`)));
check("a customer cannot call deposit_booking", !!(await errorOf(`select * from public.deposit_booking($1,'09401111111')`, [d])));
check("a customer cannot add a payment row", !!(await errorOf(`insert into public.payments (booking_id, reference, checkout_id, checkout_url, amount_centavos, status) values (1,'ref_hack','c','u',10000,'paid')`)));
await asRole("authenticated", owner);
check("even the owner cannot add a payment row", !!(await errorOf(`insert into public.payments (booking_id, reference, checkout_id, checkout_url, amount_centavos, status) values (1,'ref_hack','c','u',10000,'paid')`)));
check("even the owner cannot call deposit_paid", !!(await errorOf(`select public.deposit_paid('ref_1','pay_1',10000,'gcash')`)));
await asRole("service_role");
const info = (await db.query(`select * from public.deposit_booking($1,'09401111111')`, [d])).rows[0];
check("the server sees the booking as payable and not paid", info.payable === true && info.paid === false && info.open_reference === null, JSON.stringify(info));
await db.query(`insert into public.payments (booking_id, reference, checkout_id, checkout_url, amount_centavos) values ($1,'ref_1','co_1','https://pay.test/1',10000)`, [info.booking_id]);
const paid = async (reference, amount) => (await db.query(`select public.deposit_paid($1,'pay_1',$2,'gcash') r`, [reference, amount])).rows[0].r;
check("a wrong amount is not accepted", (await paid("ref_1", 100)) === "wrong_amount");
check("an unknown payment is reported", (await paid("ref_nope", 10000)) === "unknown");
check("the right amount marks it paid", (await paid("ref_1", 10000)) === "paid");
check("the same event twice changes nothing", (await paid("ref_1", 10000)) === "already");
await db.query(`insert into public.payments (booking_id, reference, checkout_id, checkout_url, amount_centavos) values ($1,'ref_2','co_2','https://pay.test/2',10000)`, [info.booking_id]);
const open = async () => (await db.query(`select open_url from public.deposit_booking($1,'09401111111')`, [d])).rows[0].open_url;
check("a fresh checkout page can be reused", (await open()) === "https://pay.test/2");
await db.query(`select public.deposit_closed('ref_2')`);
check("a failed checkout page is not reused", (await open()) === null);
await db.query(`select public.deposit_closed('ref_1')`);
check("closing never undoes a PAID deposit", (await paid("ref_1", 10000)) === "already");
await db.query(`delete from public.payments where reference = 'ref_2'`).catch(() => db.exec("reset role; delete from public.payments where reference = 'ref_2'"));
await asRole("anon");
check("a customer cannot close a checkout", !!(await errorOf(`select public.deposit_closed('ref_1')`)));
check("the customer now sees the paid deposit", (await status(d, "09401111111")) === 10000);
check("a customer cannot read the payments table", !!(await errorOf(`select * from public.payments`)) || (await db.query(`select * from public.payments`)).rows.length === 0);
await asRole("authenticated", stranger);
check("a signed-in non-staff user sees no payments", (await db.query(`select * from public.payments`)).rows.length === 0);
await asRole("authenticated", owner);
check("the owner sees the payment", (await db.query(`select * from public.payments`)).rows.length === 1);

// --- Security review (step 79) ---
await asRole("");
await db.exec("delete from public.booking_log");
const fresh = async (headers) => { await asRole("anon"); await db.query(`select set_config('request.headers', $1, false)`, [headers]); };
const tryBook = (n, start, name = "Flood Test", sty = 1, offset = 1) => errorOf(
  `select public.create_booking(1,$1,$2::date + $3::int,$4,$5,$6,null)`, [sty, day, offset, start, name, "0950" + String(n).padStart(7, "0")]);
await fresh('{"cf-connecting-ip":"203.0.113.7"}');
let made = 0;
for (let i = 0; i < 10; i++) if (!(await tryBook(i, 540 + i * 60))) made++;
check("one connection can make 10 bookings", made === 10, String(made));
check("the 11th from the same connection is refused, even with a new phone number", (await tryBook(10, 540, "Flood Test", 2))?.includes("TOO_MANY_HERE"));
check("a faked x-forwarded-for does not get around it", await (async () => {
  await fresh('{"cf-connecting-ip":"203.0.113.7","x-forwarded-for":"198.51.100.1"}');
  return (await tryBook(11, 540, "Flood Test", 2))?.includes("TOO_MANY_HERE");
})());
await fresh('{"cf-connecting-ip":"203.0.113.8"}');
check("another connection can still book", !(await tryBook(12, 540, "Flood Test", 2)));
let total = 11;
for (let i = 0; i < 19; i++) {
  await fresh(`{"cf-connecting-ip":"198.51.100.${i}"}`);
  if (!(await tryBook(100 + i, 540 + (i % 10) * 60, "Flood Test", 3, 2 + Math.floor(i / 10)))) total++;
}
check("30 bookings fit in one hour", total === 30, String(total));
await fresh('{"cf-connecting-ip":"198.51.100.200"}');
check("the 31st in one hour is refused (BUSY)", (await tryBook(200, 540, "Flood Test", 2, 3))?.includes("BUSY"));
check("a visitor cannot read or empty the booking log", !!(await errorOf(`select * from public.booking_log`)) && !!(await errorOf(`delete from public.booking_log`)));
await asRole("");
check("the log keeps a scrambled address, never the address itself",
  (await db.query(`select count(*)::int c from public.booking_log where ip_hash ~ '^[0-9a-f]{32}$'`)).rows[0].c === 30);
await db.exec("delete from public.booking_log");
await fresh("");
for (const name of ["Visit http://bad.example now", "www.free-prize.test", "Claim at prize-salon.com", "a@b.co"])
  check("a link in the name is refused: " + name, (await tryBook(300, 540, name, 2, 3))?.includes("BAD_NAME"));
check("a normal name with dots is accepted (Ma. Cristina Jr.)", !(await tryBook(301, 540, "Ma. Cristina D. Reyes Jr.", 2, 3)));
await asRole("authenticated", owner);
check("a staff login cannot rewrite a customer's email", !!(await errorOf(`update public.bookings set email='thief@example.com'`)));
check("visitors and staff cannot truncate bookings", !!(await errorOf(`truncate public.bookings cascade`)));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
