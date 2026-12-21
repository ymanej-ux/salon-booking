# Security notes: Salon Booking

Written for the salon owner and for the developer. Plain words on purpose.

## What is public, and what is private
| Thing | Public? | Why that is OK |
|---|---|---|
| The web pages and `config.js` (project URL + **publishable** key) | Yes, anyone can read them | The publishable key only lets a visitor knock on the door. The database lock (row-level security) decides what opens. |
| The menu: services and stylists | Yes | Customers need to see it. Nobody but the owner can change it. |
| Booked times (taken slots), with no names | Yes | Needed to show free times. |
| **Bookings** (names, phone numbers, emails) | **No** | Only signed-in staff can read them. A customer can only look up THEIR booking with code + phone. |
| The staff list (`salon_staff`) | No | A stranger sees nothing, and cannot add themselves. |
| Resend API key | **No, never in code** | Lives only in Supabase Secrets. |
| Supabase `secret` / `service_role` key | **No, never used by this app** | If you ever see one in a file or in GitHub, treat it as leaked (see "If something leaks"). |

## How each door is locked
- **Row-level security** is ON for every table. Customers have no direct access to `bookings`; they use 4 small functions
  (`taken_slots`, `create_booking`, `get_booking`, `cancel_booking`) that check everything on the server.
- **No double booking**: the database refuses two active bookings that overlap for the same stylist.
- **Admin page**: the owner signs in with a Supabase account that must ALSO be listed in `salon_staff`.
  The page keeps the login only while the tab is open (`sessionStorage`).
- **Email**: only the Edge Function sends it, only for `confirmed` bookings, only after checking the owner's login.
  Everything a customer typed is escaped before it goes into the email.
- **Web pages**: a strict Content-Security-Policy (only our own scripts, only our own Supabase project), no inline scripts,
  no `innerHTML`/`eval`. That makes it very hard to inject code into the pages (XSS).
- **Brute force**: a booking code is 8 random hex characters AND the phone number is needed, so guessing is not practical.

## Known limitations (read these)
1. **Fake bookings can block the schedule.** Anyone can book through the public page, and a "waiting" booking already
   reserves the time. A prankster or a bot could fill many slots with fake names and numbers.
   *Now:* the owner sees all waiting bookings at the top of the admin page and can cancel fakes; one phone number may
   hold at most 3 upcoming bookings. *Better later:* a bot check (for example Cloudflare Turnstile) in front of booking,
   and automatic release of "waiting" bookings that were not confirmed within 24 hours.
2. **GitHub Pages cannot send security headers**, so the policy is set in `<meta>` tags. One protection that needs a real
   header (`frame-ancestors`, which stops another site from putting the admin page in a hidden frame) is therefore missing.
3. **Free Resend test sender** only emails the address of your own Resend account. To email customers, verify a domain.
4. **A customer can type someone else's email.** That person gets one confirmation email only after the owner confirmed it.
5. **No two-step login (MFA)** for the owner yet. Use a long, unique password.

## Owner checklist (things only you can do, in the Supabase dashboard)
- [ ] **Authentication > Sign In / Providers > "Allow new users to sign up" = OFF.** Only the owner needs an account.
- [ ] The owner's password is long (12+ characters) and used nowhere else.
- [ ] **Security Advisor** (left menu: Advisors) shows no red "RLS disabled" warning for `public` tables.
- [ ] **Edge Functions > send-confirmation**: "Verify JWT" is ON.
- [ ] Resend and Supabase accounts use a password manager and two-step login.
- [ ] Run `supabase-setup.sql` again after any update of this repo (it is safe to run twice).

## How to check there is no secret in GitHub
Run these in the project folder. Blank output = nothing found.
```powershell
git log --all -p -S"sb_secret"
git log --all -p -S"service_role"
git ls-files .env
npm test
npm run check:live
```
- `npm test` includes a scan of every tracked file for secret-looking text.
- `npm run check:live` plays the attacker against the REAL project with only the public key (it never creates or deletes bookings).
- On github.com: repository > Settings > Code security > turn on **Secret scanning** and **Push protection**.

## If something leaks
1. **Resend key**: Resend dashboard > API Keys > delete it, make a new one, update the Supabase Secret.
2. **Supabase secret/service_role key**: Project Settings > API Keys > rotate/regenerate it. Anything that used the old key stops working.
3. **Owner password**: change it in Supabase > Authentication > Users.
4. Removing a secret from GitHub does NOT make it safe again: assume it was copied. Always rotate it.
