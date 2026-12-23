# Salon Booking

Online booking for a hair salon. A customer picks a service, a stylist, a date and a free time.
The owner uses an admin page to see, confirm and cancel bookings. The database refuses to book the
same stylist twice for the same time.

- Customer page: https://ymanej-ux.github.io/salon-booking/
- Owner page: https://ymanej-ux.github.io/salon-booking/admin.html
- **Salon owner or staff?** Read [OWNER-GUIDE.md](OWNER-GUIDE.md) instead. This file is for developers.
- More: [SECURITY.md](SECURITY.md) (what is locked and how), [PAYMENTS.md](PAYMENTS.md) (deposit, sandbox only).

## How it works

Plain HTML, CSS and JavaScript (no build step) on GitHub Pages. Data, login and server functions are on Supabase.
Email goes through Resend.

| File | What it does |
|---|---|
| `index.html`, `booking.js` | Customer booking page |
| `admin.html`, `admin.js` | Owner page |
| `common.js` | Shared helpers (database calls, dates, times) |
| `slots.js` | Which time slots to show, and phone number formats |
| `config.js` | Public Supabase URL and publishable key, deposit on/off |
| `sw.js`, `manifest.webmanifest` | Makes the page installable like an app |
| `supabase-setup.sql` | Tables, rules and database functions |
| `supabase/functions/` | `send-confirmation`, `create-deposit`, `maya-webhook` |
| `tests/` | Automated tests |

Opening hours (9:00 AM to 7:00 PM, a start every 30 minutes, up to 14 days ahead) are written in **both**
`slots.js`/`common.js` (what the page shows) and `supabase-setup.sql` (what the database accepts). Change both.

## Install

You need [Git](https://git-scm.com/) and [Node.js](https://nodejs.org/) (LTS). Python is only for the local web server.

```powershell
git clone https://github.com/ymanej-ux/salon-booking.git
```

```powershell
cd salon-booking
```

```powershell
npm install
```

## Run on your computer

```powershell
python -m http.server 8000 --bind 127.0.0.1
```

Open http://localhost:8000/ (customer) or http://localhost:8000/admin.html (owner). Press `Ctrl+C` to stop.
Keep `--bind 127.0.0.1`: without it, other devices on your network could read files in this folder, including `.env`.

**Warning:** the local page uses the **live** database. A booking you make here is real. Use a fake name,
no email, and cancel it afterwards. Confirmation emails are refused from `localhost` (see `ALLOWED_ORIGIN` below).

## Test

```powershell
npm test
```

Runs on your computer without internet: database rules (on a small local Postgres), time slots and phone formats,
the email function and the payment functions (with fake Resend and Maya), and a scan for secrets in the code.
Every line should show ✅ and `0 failed`.

```powershell
npm run check:live
```

Acts like an attacker against the **real** Supabase project, using only the public key.

Also test by hand before you hand over a change: book a slot, try a taken slot, leave out the phone number,
press Back, and check the browser Console (F12) for errors.

## Deploy

### 1. Website
GitHub Pages publishes the `main` branch. When you change a `.js` or `.css` file:
1. Raise its `?v=` number in `index.html` and/or `admin.html`.
2. Raise `CACHE_NAME` in `sw.js`, so installed apps get the new files.
3. Run `npm test`, commit, then push:

```powershell
git push
```

Wait a few minutes, then refresh the live page.

### 2. Database
When `supabase-setup.sql` changes: Supabase > SQL Editor > New query > paste the whole file > Run.
It is safe to run twice. `git push` does **not** update the database.

### 3. Server functions
`git push` does **not** update these either. Supabase > Edge Functions > (function) > paste its `index.ts` > Deploy.

| Function | "Verify JWT" | Secrets |
|---|---|---|
| `send-confirmation` | **ON** | `RESEND_API_KEY`; optional `FROM_EMAIL`, `SALON_NAME`, `SITE_URL`, `ALLOWED_ORIGIN` |
| `create-deposit`, `maya-webhook` | **OFF** | See [PAYMENTS.md](PAYMENTS.md) |

Secrets go in Supabase > Edge Functions > Secrets. Never put a secret or `service_role` key in a file in this repo.

Resend's test sender (`onboarding@resend.dev`) can only email your own Resend account. To email customers,
verify a domain in Resend and set `FROM_EMAIL` to an address on it.

## Set up for a new salon

1. Create a **new** Supabase project. Run `supabase-setup.sql` (change the sample services and stylists first).
2. In `config.js`, set the new project URL and publishable key.
3. In `index.html` **and** `admin.html`, change the Supabase address in the `Content-Security-Policy` line
   (`connect-src`). If you skip this, the browser blocks the database.
4. Deploy `send-confirmation`. Set its secrets, including `SITE_URL` and `ALLOWED_ORIGIN` for the new web address.
5. Supabase > Authentication > Users: create the owner user, then turn "Allow new users to sign up" **OFF**.
6. SQL Editor (use the owner's email):
   ```sql
   insert into public.salon_staff (user_id) select u.id from auth.users u where u.email = 'owner@example.com';
   ```
   If login later says the email is not confirmed:
   ```sql
   update auth.users set email_confirmed_at = now() where email = 'owner@example.com';
   ```
7. Turn on GitHub Pages (repository > Settings > Pages > branch `main`), then run `npm run check:live`.
8. Go through the owner checklist in [SECURITY.md](SECURITY.md).

## Limits to know

- One phone number can hold 3 upcoming bookings.
- One internet connection can make 10 bookings in 24 hours, and everybody together 30 in an hour.
- The owner page cannot add a booking, mark it done or missed, or set a day off.
- The online deposit is off (`DEPOSIT_ENABLED = false`).

## Status (2026-12-23)

- Live: booking, owner confirm and cancel.
- To do: verify a domain in Resend (customers cannot receive email yet), and replace the full-access Resend key
  with a "Sending access" key.
