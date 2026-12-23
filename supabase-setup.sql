-- Salon Booking Baguio: the database (CLOUD side).
-- Paste the whole file in a NEW Supabase project: SQL Editor > New query > Run.
-- Safe to run twice: it only adds what is missing.
--
-- Times are stored as "minutes since midnight" when they travel between the web page and the
-- database: 9:00 AM = 540, 9:30 AM = 570, 7:00 PM = 1140.

create extension if not exists btree_gist with schema extensions; -- needed for the no-overlap rule

-- ===== Tables =====
create table if not exists public.services (
  id            bigint generated always as identity primary key,
  name          text not null unique check (char_length(name) between 2 and 80),
  minutes       integer not null check (minutes between 15 and 480 and minutes % 15 = 0),
  price         numeric(10,2) not null default 0 check (price >= 0),
  status        text not null default 'active' check (status in ('active', 'inactive')),
  display_order integer not null default 0
);

create table if not exists public.stylists (
  id            bigint generated always as identity primary key,
  name          text not null unique check (char_length(name) between 2 and 80),
  status        text not null default 'active' check (status in ('active', 'inactive')),
  display_order integer not null default 0
);

-- Who is allowed to use the admin page (the owner and staff)
create table if not exists public.salon_staff (
  user_id uuid primary key references auth.users (id) on delete cascade
);

create table if not exists public.bookings (
  id                  bigint generated always as identity primary key,
  booking_code        text not null unique check (char_length(booking_code) <= 30),
  customer_name       text not null check (char_length(customer_name) between 2 and 150),
  contact_number      text not null check (char_length(contact_number) <= 50),
  email               text check (char_length(email) <= 150),
  service_id          bigint not null references public.services (id) on delete restrict,
  stylist_id          bigint not null references public.stylists (id) on delete restrict,
  booking_date        date not null,
  start_time          time not null,
  end_time            time not null,
  status              text not null default 'pending'
                      check (status in ('pending', 'confirmed', 'cancelled', 'completed', 'no_show')),
  notes               text check (char_length(notes) <= 500),
  confirmed_at        timestamptz,
  confirmation_sent_at timestamptz,                   -- set when the confirmation email was sent
  cancelled_at        timestamptz,
  cancellation_source text check (cancellation_source in ('customer', 'staff')),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (end_time > start_time)
);

-- Step 5 (email): for a project that was created before this column existed
alter table public.bookings add column if not exists confirmation_sent_at timestamptz;

-- NO DOUBLE BOOKING: the database itself refuses two active bookings that OVERLAP for the same stylist.
-- 1:00-2:00 and 1:30-2:30 overlap. 1:00-2:00 and 2:00-3:00 do not.
-- "pending" counts too, so a time waiting for the owner's confirmation is already reserved.
-- Cancelled, completed and no-show bookings free the time again.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'bookings_no_overlap') then
    alter table public.bookings add constraint bookings_no_overlap
      exclude using gist (
        stylist_id with =,
        tsrange(booking_date + start_time, booking_date + end_time) with &&
      ) where (status in ('pending', 'confirmed'));
  end if;
end $$;

create index if not exists bookings_by_date on public.bookings (booking_date, stylist_id);

-- ===== Locks (Row Level Security) =====
alter table public.services enable row level security;
alter table public.stylists enable row level security;
alter table public.salon_staff enable row level security;
alter table public.bookings enable row level security;

-- Is the signed-in person on the staff list?
create or replace function public.is_staff()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.salon_staff s where s.user_id = auth.uid());
$$;

drop policy if exists "anyone sees services" on public.services;
create policy "anyone sees services" on public.services for select to anon, authenticated using (true);

drop policy if exists "anyone sees stylists" on public.stylists;
create policy "anyone sees stylists" on public.stylists for select to anon, authenticated using (true);

drop policy if exists "staff sees own link" on public.salon_staff;
create policy "staff sees own link" on public.salon_staff for select to authenticated using (user_id = auth.uid());

-- Customers get NO direct access to bookings (names and phone numbers stay private).
-- Staff can see and change bookings (confirm, cancel). Nobody deletes: a cancelled booking is kept.
drop policy if exists "staff reads bookings" on public.bookings;
create policy "staff reads bookings" on public.bookings for select to authenticated using (public.is_staff());

drop policy if exists "staff changes bookings" on public.bookings;
create policy "staff changes bookings" on public.bookings for update to authenticated
  using (public.is_staff()) with check (public.is_staff());

-- A short memory of who booked in the last 24 hours, to stop one person from filling the schedule.
-- It keeps a scrambled (hashed) internet address, never the address itself. Nobody can read it from outside.
create table if not exists public.booking_log (
  id         bigint generated always as identity primary key,
  ip_hash    text,
  created_at timestamptz not null default now()
);
alter table public.booking_log enable row level security;
revoke all on public.booking_log from anon, authenticated;

-- The visitor's internet address, scrambled. NULL if it is not known.
create or replace function public.visitor_hash()
returns text
language plpgsql stable set search_path = ''
as $$
declare
  v_headers json;
  v_ip inet;
begin
  v_headers := nullif(current_setting('request.headers', true), '')::json;
  -- cf-connecting-ip is written by Cloudflare (in front of Supabase), so a visitor cannot fake it
  v_ip := nullif(trim(coalesce(v_headers ->> 'cf-connecting-ip', split_part(v_headers ->> 'x-forwarded-for', ',', 1))), '')::inet;
  if family(v_ip) = 6 then v_ip := network(set_masklen(v_ip, 64))::inet; end if; -- one home has many IPv6 addresses
  return md5(host(v_ip));
exception
  when others then return null;
end;
$$;
revoke all on function public.visitor_hash() from public, anon, authenticated;

-- ===== What customers are allowed to do: only these functions =====
-- Opening hours: 9:00 AM to 7:00 PM, start times every 30 minutes, up to 14 days ahead.

-- 1. Which times are taken for this stylist? (no names, no phone numbers)
create or replace function public.taken_slots(p_stylist bigint, p_date date)
returns table (start_time time, end_time time)
language sql security definer set search_path = ''
as $$
  select b.start_time, b.end_time from public.bookings b
  where b.stylist_id = p_stylist and b.booking_date = p_date and b.status in ('pending', 'confirmed');
$$;

-- 2. Book. The length comes from the SERVICE (the page cannot choose it).
create or replace function public.create_booking(
  p_service bigint, p_stylist bigint, p_date date, p_start integer,
  p_name text, p_phone text, p_email text
)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_now     timestamp := now() at time zone 'Asia/Manila';
  v_name    text := trim(p_name);
  v_phone   text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_email   text := nullif(trim(p_email), '');
  v_minutes integer;
  v_end     integer;
  v_visitor text := public.visitor_hash();
  v_code    text := 'SB-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
begin
  -- no new lines or other control characters in a name (it ends up in an email)
  if v_name is null or char_length(v_name) not between 2 and 60 or v_name ~ '[[:cntrl:]]' then raise exception 'BAD_NAME'; end if;
  -- no web links in a name: the salon's email would carry a stranger's link to whatever address they typed
  if v_name ~* '(://|www\.|@|[a-z0-9-]\.(com|net|org|ph|xyz|info|io|ly|ru|top|link|site|online)\M)' then raise exception 'BAD_NAME'; end if;
  if v_phone !~ '^09[0-9]{9}$' then raise exception 'BAD_PHONE'; end if;
  -- ONE plain address: letters, numbers and . _ % + - then @ then a domain with a dot. No spaces, commas or new lines.
  if v_email is not null and (char_length(v_email) > 150
      or v_email !~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$') then raise exception 'BAD_EMAIL'; end if;

  select s.minutes into v_minutes from public.services s where s.id = p_service and s.status = 'active';
  if v_minutes is null then raise exception 'BAD_SERVICE'; end if;
  if not exists (select 1 from public.stylists t where t.id = p_stylist and t.status = 'active') then
    raise exception 'BAD_STYLIST';
  end if;

  v_end := p_start + v_minutes;
  if p_date is null or p_start is null
     or p_start < 540 or v_end > 1140 or p_start % 30 <> 0
     or p_date > v_now::date + 14
     or p_date + make_time(p_start / 60, p_start % 60, 0) <= v_now then
    raise exception 'BAD_TIME';
  end if;

  -- Protection against someone filling up the whole schedule.
  -- One booking at a time from here on, so many requests sent together cannot all slip under a limit.
  perform pg_advisory_xact_lock(hashtext('salon.create_booking'));
  delete from public.booking_log where created_at < now() - interval '24 hours';
  -- one internet connection: 10 bookings a day (roomy, because mobile phones often share one address)
  if (select count(*) from public.booking_log l where l.ip_hash = v_visitor) >= 10 then
    raise exception 'TOO_MANY_HERE';
  end if;
  -- everybody together: 30 new bookings an hour, far more than a real salon gets
  if (select count(*) from public.booking_log l where l.created_at > now() - interval '1 hour') >= 30 then
    raise exception 'BUSY';
  end if;
  -- one phone number: 3 upcoming bookings
  if (select count(*) from public.bookings b
      where b.contact_number = v_phone and b.status in ('pending', 'confirmed') and b.booking_date >= v_now::date) >= 3 then
    raise exception 'TOO_MANY';
  end if;

  insert into public.bookings (service_id, stylist_id, booking_date, start_time, end_time,
                               customer_name, contact_number, email, booking_code)
  values (p_service, p_stylist, p_date, make_time(p_start / 60, p_start % 60, 0), make_time(v_end / 60, v_end % 60, 0),
          v_name, v_phone, v_email, v_code);
  insert into public.booking_log (ip_hash) values (v_visitor);
  return v_code;
exception
  when exclusion_violation then raise exception 'SLOT_TAKEN';
end;
$$;

-- 3. Look up my booking (needs BOTH the booking code and the phone number)
create or replace function public.get_booking(p_code text, p_phone text)
returns table (service_name text, stylist_name text, booking_date date, start_time time, end_time time, status text)
language sql security definer set search_path = ''
as $$
  select s.name, t.name, b.booking_date, b.start_time, b.end_time, b.status
  from public.bookings b
  join public.services s on s.id = b.service_id
  join public.stylists t on t.id = b.stylist_id
  where b.booking_code = upper(trim(p_code))
    and b.contact_number = regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
$$;

-- 4. Cancel (needs BOTH the booking code and the phone number; not after the start time)
create or replace function public.cancel_booking(p_code text, p_phone text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_now timestamp := now() at time zone 'Asia/Manila';
begin
  update public.bookings b
     set status = 'cancelled', cancelled_at = now(), cancellation_source = 'customer', updated_at = now()
   where b.booking_code = upper(trim(p_code))
     and b.contact_number = regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g')
     and b.status in ('pending', 'confirmed')
     and b.booking_date + b.start_time > v_now;
  return found;
end;
$$;

revoke all on function public.taken_slots(bigint, date) from public;
revoke all on function public.create_booking(bigint, bigint, date, integer, text, text, text) from public;
revoke all on function public.get_booking(text, text) from public;
revoke all on function public.cancel_booking(text, text) from public;
grant execute on function public.taken_slots(bigint, date) to anon, authenticated;
grant execute on function public.create_booking(bigint, bigint, date, integer, text, text, text) to anon, authenticated;
grant execute on function public.get_booking(text, text) to anon, authenticated;
grant execute on function public.cancel_booking(text, text) to anon, authenticated;

-- ===== Only the writes the app really needs =====
-- Row-level security already blocks strangers. This is a second lock: visitors cannot write to any table,
-- and even a signed-in staff page can change only a booking's status (not names, phones, emails or times).
revoke insert, update, delete, truncate, references, trigger
  on public.services, public.stylists, public.salon_staff, public.bookings from anon, authenticated;
grant update (status, confirmed_at, confirmation_sent_at, cancelled_at, cancellation_source, updated_at)
  on public.bookings to authenticated;

-- ===== Sample data (change the names and prices later in Table Editor) =====
insert into public.services (name, minutes, price, display_order) values
  ('Haircut',               45,  250, 1),
  ('Shampoo and blow dry',  30,  200, 2),
  ('Hair color',           120, 1500, 3),
  ('Rebond',               180, 2500, 4)
on conflict (name) do nothing;

insert into public.stylists (name, display_order) values
  ('Ana', 1), ('Ben', 2), ('Carla', 3)
on conflict (name) do nothing;

-- ===== AFTER you create the owner's user (Authentication > Users), run this line by itself,
--       with the owner's email in place of the example, and without the two dashes: =====
-- insert into public.salon_staff (user_id) select u.id from auth.users u where u.email = 'owner@example.com';

-- ===== Step 7: online deposit (Maya sandbox) =====
-- One row per checkout page we opened at Maya. Only the server functions write here
-- (they use the server key). The owner can read it. Customers cannot.
create table if not exists public.payments (
  id                  bigint generated always as identity primary key,
  booking_id          bigint not null references public.bookings (id) on delete restrict,
  reference           text not null unique,             -- our number, sent to Maya
  checkout_id         text not null,
  checkout_url        text not null,
  amount_centavos     integer not null check (amount_centavos >= 100),
  status              text not null default 'pending' check (status in ('pending', 'paid', 'expired')),
  payment_id          text,
  method              text,
  created_at          timestamptz not null default now(),
  paid_at             timestamptz
);
create index if not exists payments_by_booking on public.payments (booking_id);

alter table public.payments enable row level security;
revoke insert, update, delete, truncate, references, trigger on public.payments from anon, authenticated;
drop policy if exists "staff reads payments" on public.payments;
create policy "staff reads payments" on public.payments for select to authenticated using (public.is_staff());
grant select on public.payments to authenticated;
grant select, insert, update on public.payments to service_role;

-- How much deposit is paid for MY booking (needs code AND phone). NULL = no such booking.
create or replace function public.deposit_status(p_code text, p_phone text)
returns integer
language sql security definer set search_path = ''
as $$
  select coalesce((select sum(p.amount_centavos) from public.payments p where p.booking_id = b.id and p.status = 'paid'), 0)::integer
  from public.bookings b
  where b.booking_code = upper(trim(p_code))
    and b.contact_number = regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
$$;

-- SERVER ONLY: what the deposit function needs to know about a booking
create or replace function public.deposit_booking(p_code text, p_phone text)
returns table (booking_id bigint, booking_code text, service_name text, price numeric, payable boolean, paid boolean,
               open_reference text, open_checkout_id text, open_url text)
language sql security definer set search_path = ''
as $$
  select b.id, b.booking_code, s.name, s.price,
    b.status in ('pending', 'confirmed') and b.booking_date + b.start_time > (now() at time zone 'Asia/Manila'),
    exists (select 1 from public.payments p where p.booking_id = b.id and p.status = 'paid'),
    o.reference, o.checkout_id, o.checkout_url
  from public.bookings b join public.services s on s.id = b.service_id
  left join lateral (select p.reference, p.checkout_id, p.checkout_url from public.payments p
     where p.booking_id = b.id and p.status = 'pending' and p.created_at > now() - interval '60 minutes'
     order by p.id desc limit 1) o on true
  where b.booking_code = upper(trim(p_code))
    and b.contact_number = regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
$$;

-- SERVER ONLY: called after Maya says the money is in. Safe to call twice.
create or replace function public.deposit_paid(p_reference text, p_payment text, p_amount integer, p_method text)
returns text
language plpgsql security definer set search_path = ''
as $$
begin
  update public.payments
     set status = 'paid', payment_id = p_payment, method = p_method, paid_at = now()
   where reference = p_reference and status <> 'paid' and amount_centavos = p_amount;
  if found then return 'paid'; end if;
  if exists (select 1 from public.payments where reference = p_reference and status = 'paid') then return 'already'; end if;
  if exists (select 1 from public.payments where reference = p_reference) then return 'wrong_amount'; end if;
  return 'unknown';
end;
$$;

-- SERVER ONLY: a checkout that failed, expired or was cancelled is closed
create or replace function public.deposit_closed(p_reference text)
returns void
language sql security definer set search_path = ''
as $$
  update public.payments set status = 'expired' where reference = p_reference and status = 'pending';
$$;

revoke all on function public.deposit_status(text, text) from public;
revoke all on function public.deposit_closed(text) from public, anon, authenticated;
grant execute on function public.deposit_closed(text) to service_role;
grant execute on function public.deposit_status(text, text) to anon, authenticated;
-- Supabase gives new functions to everyone by default, so take these two away by name
revoke all on function public.deposit_booking(text, text) from public, anon, authenticated;
revoke all on function public.deposit_paid(text, text, integer, text) from public, anon, authenticated;
grant execute on function public.deposit_booking(text, text) to service_role;
grant execute on function public.deposit_paid(text, text, integer, text) to service_role;
