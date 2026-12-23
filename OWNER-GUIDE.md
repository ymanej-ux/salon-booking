# Owner's Guide: Salon Booking
### Gabay para sa may-ari ng salon

Your customers book online. Your job is to **confirm** or **cancel** each booking.
(*Ikaw ang magko-confirm o magka-cancel.*)

| Page | Address |
|---|---|
| For customers (share this) | https://ymanej-ux.github.io/salon-booking/ |
| For you only (owner page) | https://ymanej-ux.github.io/salon-booking/admin.html |

**Tip:** Bookmark the owner page on your phone. (*I-save para madaling buksan.*)

> ⚠️ **Important: email.** Right now, **customers do not receive the confirmation email**.
> After you press **Confirm**, please **text or call** the customer. (*I-text muna sila.*)
> Ask your developer to finish the email setup.

---

## Every day (Araw-araw)

1. **Morning:** open the owner page and check today's bookings.
2. **A few times a day:** press **Refresh** and answer the waiting bookings.
   The page does **not** update by itself, and it does **not** notify you.
   (*Walang notification, kaya i-check mo nang madalas.*)
3. **Closing:** check tomorrow's bookings, then **Sign out**.

A waiting booking already holds the time. Other customers cannot take it.

---

## 1. Sign in (Mag-log in)

1. Open the owner page.
2. Type your **Email** and **Password**.
3. Press **Sign in**.

📸 **SCREENSHOT 1:** the "Owner sign in" form (empty, no email or password typed).
<!-- ![Sign in form](docs/screenshots/01-sign-in.png) -->

You stay signed in only while that tab is open. If it says "Please sign in again", just sign in again.

---

## 2. Confirm a booking (I-confirm)

1. Look at **Waiting for your confirmation**. It shows the date, time, service, stylist,
   customer name, mobile number, price and booking code.
2. Check that the stylist can do that time.
3. Press **Confirm**.
4. **Text or call the customer.** Sample message:

> Hi [name]! Confirmed na po ang booking ninyo: [service] kay [stylist], [date] at [time].
> Booking code: [code]. See you po! — [salon name]

📸 **SCREENSHOT 2:** one waiting booking with the **Confirm** button.
<!-- ![A waiting booking](docs/screenshots/02-waiting.png) -->

If you see **"Confirmed, but the email was not sent"**, the booking **is** confirmed. Just text the customer.

If the customer gave no email, you will see "This customer gave no email address". That is normal.

---

## 3. Cancel a booking (I-cancel)

1. Find the booking (in the waiting list, or under **Bookings for the day**).
2. Press **Cancel booking**.
3. A box asks "Cancel the booking of …?" Read the name and time, then press **OK**.
4. **Text or call the customer.** The app does not tell them.

> ⚠️ There is **no undo**. (*Hindi na maibabalik.*) If you cancelled by mistake, make a new booking
> (see task 5).

📸 **SCREENSHOT 3:** a booking with the **Cancel booking** button.
<!-- ![Cancel button](docs/screenshots/03-cancel.png) -->

📸 **SCREENSHOT 4:** the "Cancel the booking of …?" box.
<!-- ![Cancel question](docs/screenshots/04-cancel-question.png) -->

Customers can also cancel by themselves. It then shows **Cancelled** and the time is free again.

---

## 4. See the bookings for any day (Tingnan ang schedule)

1. Go to **Bookings for the day**.
2. Choose the **Date**.

| Word on the booking | Meaning |
|---|---|
| **Waiting for confirmation** | You have not answered yet |
| **Confirmed** | The customer is expected |
| **Cancelled** | Will not come; the time is free |

📸 **SCREENSHOT 5:** **Bookings for the day** with a date chosen.
<!-- ![Day list](docs/screenshots/05-day.png) -->

---

## 5. Walk-in or phone call (Tumawag o dumating)

The owner page has no "add booking" button. Use the **customer page**:

1. Open the customer page.
2. Choose the service, stylist, date and time.
3. Type the customer's name and **their** mobile number.
4. Press **Book**. Write down the booking code.
5. Go back to the owner page, press **Refresh**, then **Confirm**.

📸 **SCREENSHOT 6:** the customer page with a time chosen (use a fake name and number).
<!-- ![Booking a walk-in](docs/screenshots/06-walk-in.png) -->

Only times **later than now** appear. For a walk-in who sits down right away, choose the next free time.

**Limits:** one mobile number can have **3 upcoming bookings**. The salon's Wi-Fi (or your phone) can make
**10 bookings in 24 hours**. If you reach that, write the booking in your notebook for now.

---

## 6. A stylist is absent (Absent ang stylist)

The app has no "day off" button.

1. Choose that date under **Bookings for the day**.
2. Call each customer of that stylist. Offer another stylist or another day.
3. **Cancel** the old booking, then make a new one (task 5).

Customers can still pick the absent stylist online, so keep checking. For a long leave, ask your developer
to hide the stylist.

---

## Problems (Kapag may problema)

| What you see | What to do |
|---|---|
| "Could not sign in" | Check the email and password. Check Caps Lock. |
| "This account is not on the salon staff list" | Ask your developer to add the account. |
| "No internet" | Check Wi-Fi or mobile data, then press **Refresh**. |
| "This booking was already changed" | The customer may have cancelled. Look at the updated list. |
| "Could not load the bookings" | Press **Refresh**. If it stays, call your developer. |
| A customer lost the booking code | Find their name on that date; the code is at the end of the same line. |
| "Too many bookings" for a customer | See the limits in task 5. |

**When you call your developer,** send a screenshot and say what you pressed. **Never send your password.**

---

## Keep customer information safe (Ingatan ang info)

- Do not share your password. Do not post screenshots with customer names or numbers.
- On a shared computer, press **Sign out** when you finish.

**Developer contact (Tawagan):** ____________________

---

<sub>Note for whoever adds the screenshots: save them in `docs/screenshots/` with the names shown, then delete
`<!--` and `-->` around each image line. This repository is **public**, so use **fake** names and numbers only.</sub>
