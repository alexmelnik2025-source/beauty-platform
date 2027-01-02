# Booking and salon page: server contract (branch local/n/booking-server)

Types: packages/api-client/src/schema.d.ts. Migration 20270102120000_booking_funnel_staff_handle. Old fields and calls are unchanged; everything below is added.
It contains local/n/search-server (see search-contract.md for the search).

## A. Sign-in at the end, in the app

1. `POST /v1/public/locations/:slug/holds` (not signed in). New answer field `changeableUntil` ("Bezpłatnie odwołasz do …"). New optional body field `attemptId` (see B).
2. `POST /v1/public/holds/:holdId/code` as the website: name, phone, email, locale, acceptTerms, marketingConsent.
3. `POST /v1/public/holds/:holdId/confirm` with `signIn: true, clientType: "mobile"` + code (+ wishes, products, promoCode, payNoticeAccepted as before).
   - Answer: the booking + `session {token, expiresAt, person}` = the same as from `/v1/client/auth/verify`. Save it as the ordinary sign-in does (Keychain, push registration…).
   - `session` is given ONCE. A retry with the same Idempotency-Key answers the booking without `session` (also when `signedIn` is true): show the booked visit and offer the ordinary sign-in by code. Look at `session`, not at `signedIn`.
   - No `session` after a code by SMS (it proves the phone, not the address). In the app send only e-mail codes.
   - 403 BOOKING_PHONE_ONLY / BOOKING_PAY_FIRST: no session. PAY_FIRST: repeat with `payNoticeAccepted: true` and the same code (a new Idempotency-Key).
   - The visit counts as booked in the app (bonuses), as for a client who signed in first.

- A client already signed in: unchanged, `POST /v1/client/holds/:holdId/confirm`.
- Website: unchanged (`signIn: true`, cookie).
- Codes: 3 per hold, 5 attempts per code; the code lives as long as the hold; `…/extend` moves both.

## B. Booking funnel

`attemptId` = `crypto.randomUUID()` made when the salon page (or the booking, if opened directly) opens. Keep it in memory only, never on disk, never a device/client id. New one after a booking, for another salon, or after 2 hours.

- `POST /v1/public/locations/:slug/booking-events` → 204, `{attemptId, step, source: "app"|"web", returning?}`. Do not wait, do not retry, ignore errors. 120/min per address.
  steps the screen sends: `salon_opened`, `started` (the booking was opened), `times_shown` (at least one free time on the screen), `no_times` (none was found for the chosen service and specialist), `details_opened` (contact form, or the summary of a signed-in client).
  Repeats are not counted twice. `returning`: true/false only when the screen knows (own visits of a signed-in client), else leave out.
- The server itself counts: time chosen, time lost, hold ended, code sent, code right, booked. For that send the same `attemptId` in the hold body. Also keep sending `channel: "app"` from the app.
- `GET /v1/admin/booking-funnel?from&to&by=total|salon|day&salon=slug` — platform administrator only, no screen now.

## C. The time was taken

`POST /v1/public/locations/:slug/alternatives` → 200 (POST so the hold token is never in an address). 60/min per address. Call it after 409 SLOT_TAKEN **without** details on a hold (details `HOLD_NOT_EXTENDABLE` = own time held too long), or when a hold ended and the same time is gone.
Body `{serviceId, staffId? (omit = anyone), start (the lost one), holdToken? (the time still held while changing it)}`.
Answer:

- `lost {start, date, time}`, `today`, `timezone`, `currency`
- `stillFree`: the time is free after all: offer it first
- `nearest[]` up to 3 `{start, date, time, priceGrosze, discountPercent, staffId, staffName, durationMinutes}`: of the chosen specialist (anyone's without staffId), same day first, then up to 7 days later. Heading by `date`: all equal `lost.date` → "Nazar, tego samego dnia", else show the day.
- `sameHour[]` up to 10 `SalonSpecialistTimes {staffId, handle, name, photoUrl, specialties, customSpecialty, rating, reviewCount, service {id, name, durationMinutes, priceGrosze}, times[1]}`: free at exactly that time. Show `times[0].priceGrosze` (with the happy hour).
  Nothing is held or changed: a tap makes a normal hold with that staffId + start and shows the summary again. Name, wishes and photos stay on the phone; the promo code and bonuses are checked anew.
  "Powiadom mnie" = the existing waiting list.

## D. First screen of the salon

- `GET /v1/public/locations/:slug/nearest-time` → `{today, currency, nearest: {start, date, time, priceGrosze, discountPercent, serviceId, serviceName, staffId, staffName, durationMinutes} | null}`. A separate call, like free-today: show the page first. null → no line at all. "Dziś" when `date === today`. "Umów" → the summary with this service, specialist and time, the service can be changed there.
- Keep it on the phone as free-today is kept; if the time is gone meanwhile the hold answers SLOT_TAKEN → C.
- Rating, address, opening hours: already in GET /public/locations/:slug (+ reviews); distance is counted on the phone.

## E. Specialist's page

`GET /v1/public/locations/:slug/specialists/:handle?serviceId=` — `handle` may also be an earlier handle or the staff id (old links `?staff=<id>` and printed QR codes: open the page with that id).

- `staffId, handle (current: replace the address with it), name, bookable, today, salon {slug, name, addressLine, city, postalCode, state, phone, timezone, currency, photoUrl}`
- `profile {photoUrl, bio, languages, specialties, customSpecialty, skills, rating, reviewCount, works[] {id, url, caption, serviceName}, services[] {id, name, description, photoUrl, priceGrosze, durationMinutes}}` — own prices and durations; rating as today (no threshold)
- `timesFor` (service id) + `times[]` up to 3; `timesCheckedUntil`: with no times say "Brak wolnych terminów do …" and let the client pick a day. `serviceId` asks for another service.
- `bookable: false` → "{name} już tu nie przyjmuje": `profile` is null, `others[]` up to 10 `SalonSpecialistTimes` with up to 3 times each + button to the salon. `?serviceId=` is respected here too.
- 404 only when nobody of this salon has or had it.
- Reviews: existing `GET /v1/public/locations/:slug/reviews?staffId=…` (20 per page; show the first few).
- Handles: `staff[].handle` in the public salon page and `Staff.handle` in the cabinet / business app ("Mój link": salon slug + handle). Made once from the name; a new name does not change it. Only on request: PATCH staff `{handle, version}` (owner/manager; 2–40 of a–z, 0–9, "-"; 409 HANDLE_TAKEN); the earlier handle keeps working.
- Suggested web address: `/b/<salon slug>/<handle>` (`privacy` and `regulamin` are never given as handles).

## F. Days

`bookingHorizonDays` in the public salon page: days from `todayHours.date` to `todayHours.date + bookingHorizonDays`, both included. `GET …/availability` takes at most 31 days per request: ask in ranges as the client scrolls.

Status: committed and usable; tests and measurements follow. Changes, if any, will be written at the end of this file.
