# Salon Booking

Online booking for a hair salon. A customer picks a service, a stylist, a date and a free
time slot. The owner uses an admin page to see, confirm and cancel bookings. A time slot can never be
booked twice for the same stylist (the database refuses it).

Started as a copy of the pickleball booking demo (the original project is unchanged).

## Links
- Customer page: https://ymanej-ux.github.io/salon-booking/
- Owner page: https://ymanej-ux.github.io/salon-booking/admin.html

## Build steps (all done)
1. Setup
2. Database: services, stylists, bookings, no double booking
3. Customer booking page
4. Admin page: see, confirm, cancel
5. Confirmation email (Supabase Edge Function + Resend)
6. Security check

## Status (2026-12-21)
- Live and working end to end: a customer books, the owner confirms in the admin page, and the
  confirmation email arrives (tested with a real booking).
- Supabase: `supabase-setup.sql` applied, sign-ups OFF, owner account added to `salon_staff`,
  `send-confirmation` deployed with "Verify JWT" ON, `RESEND_API_KEY` stored in Supabase Secrets.
- `npm run check:live`: 20 passed, 0 failed, 0 warnings.
- Not done yet: a verified domain in Resend (so far only the Resend account owner's email can receive
  messages), and replacing the first Resend key (full access) with a "Sending access" key.

## Confirmation email (step 5)
When the owner presses Confirm, the admin page asks the Edge Function `send-confirmation`
(`supabase/functions/send-confirmation/index.ts`) to email the customer through Resend.
1. Supabase SQL Editor: run `supabase-setup.sql` again (it adds the `confirmation_sent_at` column).
2. Supabase > Edge Functions > Deploy a new function > Via Editor. Name: `send-confirmation`.
   Paste the whole `index.ts`. Keep "Verify JWT" ON.
3. Supabase > Edge Functions > Secrets: add `RESEND_API_KEY` (from resend.com). Optional: `FROM_EMAIL`,
   `SALON_NAME`, `SITE_URL`, `ALLOWED_ORIGIN`.
4. Resend's test sender (`onboarding@resend.dev`) can only email the address of your own Resend account.
   To email any customer, verify a domain in Resend and set `FROM_EMAIL` to an address on it.

## Online deposit (step 7, sandbox only, switched off)
Maya or card through Maya Checkout (sandbox). See `PAYMENTS.md`. Off until `DEPOSIT_ENABLED` in `config.js` is `true`.

## Owner setup (one time)
1. Supabase > Authentication > Users > create the owner user (turn "Allow new users to sign up" OFF afterwards).
2. Supabase SQL Editor, replace the email with the owner's:
   `insert into public.salon_staff (user_id) select u.id from auth.users u where u.email = 'owner@example.com';`
3. If login says the email is not confirmed:
   `update auth.users set email_confirmed_at = now() where email = 'owner@example.com';`
4. Open the admin page and sign in.

## Tests
`npm install` once, then `npm test` (database rules, time slots, and the email function with a fake Resend).
`npm run check:live` tests the real Supabase project from an attacker's point of view (public key only).

## Rules
- The salon uses its OWN Supabase project. `config.js` holds only the public URL and publishable key.
- Never put a secret / service_role key in browser files. Secrets go in `.env` (ignored by git) or Supabase Secrets.
