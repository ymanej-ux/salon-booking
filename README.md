# Salon Booking Baguio

Online booking for a hair salon in Baguio City. A customer picks a service, a stylist, a date and a free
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

## Rules
- The salon uses its OWN Supabase project. `config.js` holds only the public URL and publishable key.
- Never put a secret / service_role key in browser files. Secrets go in `.env` (ignored by git) or Supabase Secrets.
