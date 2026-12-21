# Salon Booking

Online booking for a hair salon. A customer picks a service, a stylist, a date and a free
time slot. The owner uses an admin page to see, confirm and cancel bookings. A time slot can never be
booked twice for the same stylist (the database refuses it).

Started as a copy of the pickleball booking demo (the original project is unchanged).

## Build steps
1. Setup (this step)
2. Database: services, stylists, bookings, no double booking
3. Customer booking page
4. Admin page: see, confirm, cancel
5. Confirmation email (Supabase Edge Function + Resend)
6. Security check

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

## Tests
`npm install` once, then `npm test` (database rules, time slots, and the email function with a fake Resend).

## Rules
- The salon uses its OWN Supabase project. `config.js` holds only the public URL and publishable key.
- Never put a secret / service_role key in browser files. Secrets go in `.env` (ignored by git) or Supabase Secrets.
