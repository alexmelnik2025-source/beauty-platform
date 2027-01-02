import type { American } from './american';
import type { Dict } from './pl';

/**
 * The words of the cabinet of a salon in the USA that differ from `en`. Taxes and legal texts are
 * not here. Loaded only for such a salon (components/Session.tsx).
 */
export const enUS: American<Dict> = {
  salonCountry: {
    currencyLocked:
      'The salon already has prices, appointments or other amounts in {currency}. Choose a country with the same currency. Another currency needs a separate salon.',
  },
  daySummary: {
    checkout: 'Check out the appointment',
    receipts: 'Appointment receipts',
    voucher: 'Gift card',
    none: 'No paid appointments.',
    payout: 'Payout',
  },
  reservation: {
    visitsTitle: 'There are already appointments here',
    visitsText:
      'Appointments booked at this time: {count}. They will stay in the calendar unchanged.',
    visitsTextUnknown:
      'There are appointments booked at this time. They will stay in the calendar unchanged.',
  },
  reminders: {
    late: 'Appointment-day reminder',
    days: 'Days before the appointment',
    hours: 'Hours before the appointment',
    success: 'Appointment confirmed',
  },
  errors: {
    BASE_NOT_CONFIGURED: 'Choose the catalog, price group and warehouse first.',
    BASE_INVALID_CHOICE:
      'This choice does not fit: the price group must be in the salon currency and in the chosen catalog.',
    DAY_NOT_STARTED:
      'This day has not come yet — the register is closed out at the end of the day.',
    SLOTS_AVAILABLE: 'There are available times on this day — pick one of them.',
    OUT_OF_STOCK: 'Not enough units in stock — correct the stock in “Products”.',
    PRODUCT_RESERVED: 'Clients have units of this product reserved. Cancel its reservations first.',
    EAN_TAKEN: 'A card with this EAN is already in the catalog — pick it from the list.',
    MARKETPLACE_NEEDS_CARD: 'To sell in the Shop, the product needs a catalog card.',
    VOUCHER_BALANCE: 'Less is left on the gift card — enter an amount no bigger than what is left.',
    VOUCHER_EXPIRED: 'This gift card is no longer valid.',
    VOUCHER_CANCELLED: 'This gift card was canceled.',
    VISIT_NOT_PAYABLE:
      'A gift card can pay only a booked or completed appointment — not a canceled or missed one.',
    LOYALTY_DISABLED: 'The loyalty program is turned off.',
    VISIT_COVERED: 'Nothing is left to pay for this appointment.',
    VISIT_ALREADY_PAID: 'Refund the appointment payment first.',
    LOYALTY_NOT_ENOUGH: 'The rewards balance is not high enough for this payment.',
    COUPON_NOT_ACTIVE: 'This coupon is already used, canceled or no longer valid.',
    COUPON_NOT_COMBINABLE: 'The salon does not combine discounts — one coupon per appointment.',
    COUPON_NO_DISCOUNT: 'The appointment already has the largest discount the salon allows.',
    VISIT_NOT_CHANGEABLE:
      'Coupons can be changed only on an unpaid appointment that is booked or has just taken place.',
    SERVICE_IN_USE:
      'This service already has appointments or is part of a loyalty reward — you can only hide it (uncheck “Can be booked”).',
    BOOKING_PAY_FIRST:
      'Before your next online booking the salon asks you to pay for earlier missed appointments. Pay in the salon or contact the salon.',
    NO_NEXT_VISIT:
      'You have no next appointment in this salon — book one and we will set the product aside.',
    REVIEW_NOT_POSSIBLE: 'This appointment can no longer be reviewed.',
    HAS_PRODUCT_SALES:
      'Products were sold at this appointment — remove them from “Products” first, then change the status.',
    CANCEL_TOO_LATE:
      '12 hours have passed since the appointment started — only the owner can cancel it now.',
    TOO_LONG_AGO: 'A past appointment can be added for today or yesterday only.',
    CUSTOMER_HAS_UPCOMING_VISITS:
      'The client has upcoming appointments — cancel them first, then erase the data.',
    LEGAL_TEXTS_REQUIRED:
      "Fill in the company details and the salon's phone first, or write your own booking terms and privacy policy — online booking cannot be turned on without them.",
    SMS_UNAVAILABLE: 'Codes by text message are not available right now. Choose email.',
  },
  onboarding: {
    address: 'Street address, apt/suite',
    postalCode: 'ZIP code',
  },
  nav: {
    waitingList: 'Waitlist',
    vouchers: 'Gift cards',
  },
  directory: {
    notOnMap:
      'Your salon is not on the catalog map yet. Paste the coordinates from Google Maps below — clients will see the salon on the map (without them it is only in the list).',
    coordinates: 'Place on the catalog map',
    coordinatesHint:
      'Optional. In Google Maps, right-click the salon and copy the first line (e.g. 30.26720, -97.74310).',
    coordinatesInvalid: 'Enter two numbers separated by a comma, e.g. 30.26720, -97.74310.',
  },
  firstSteps: {
    steps: {
      online: 'Turn on online booking',
    },
  },
  calendar: {
    showCancelled: 'Show canceled',
    moveTitle: 'Move this appointment?',
    dragHint:
      'Drag an appointment with the mouse and let go where it should be — it saves at once.',
    till: 'Register',
    tillUnclosed: 'The register for {day} was not closed out.',
    tillOwn: 'your appointments only',
    tillLabel:
      "Register — the day's money (appointments with products, gift cards sold) by payment method, as in “Close out the register”",
    clientsNowHint:
      'This is how the salon looks in the catalog and on the booking page — by the team’s hours, special days, time off and salon-wide blocks.',
    tillClose: 'Close out the register',
    tillExpected: 'Cash for appointments this day: {sum}',
    tillCounted: 'Cash in the register',
    tillClosed: 'Register closed out',
    tillShouldBe:
      'Should be in the register: {sum} (cash appointments {visits}, in {in}, out {out})',
    tillVouchersSold: 'Gift cards sold for cash: {sum}',
    tillVisitsProducts: 'Including products sold at the appointments: {sum}.',
    tillVisitsVouchers:
      'Paid for appointments with gift cards: {sum} — this money is not in the register (the salon took it when the gift card was sold).',
    tillOther: 'Not in cash — check with the card reader and the bank:',
    tillNonCashChecked: 'Checked with the card reader and the bank',
    tillNonCashCheckedDone: 'not in cash checked with the card reader',
    tillOtherVisits: 'appointments: {n}',
    tillOtherVouchers: 'gift cards: {n}',
  },
  appointment: {
    owedNotice: 'Also pays for missed appointments: {sum}',
    status: {
      cancelled: 'Canceled',
    },
    firstVisit: 'First appointment',
    birthdayToday: 'Birthday on the appointment day',
    sms: 'Text message',
    cancelOwnerOnly:
      'More than 12 hours since the appointment started — only the owner can cancel it.',
    cancelReason: 'Reason for canceling',
    markCame: 'Arrived',
    markNoShow: 'No-show',
    rebookOffer: {
      send: 'Offer a new time',
      hint: 'The client gets an email “Book a new date” with the booking link.',
      sent: 'The new time was offered.',
    },
    paidHint: 'Clients who booked in the app earn rewards when the appointment is paid.',
    paymentMethodHint:
      'How the client paid — for the report and the register total. You can skip it.',
    tipHint:
      'Only for the report and the day’s register — not part of the appointment price. An empty field removes the tip.',
    toPay: 'Amount due',
    couponsHint: 'A coupon lowers the price of the appointment — use it before marking it paid.',
    walkInNote:
      'This time has already passed — the appointment will be saved as completed (a walk-in client). The client gets no email.',
    repeatHint: 'The same time every week — e.g. appointments that are still in Booksy.',
    skippedWeeks:
      'Blocked: {count}. These days stayed free because they have appointments: {dates}.',
    events: {
      cancelled: 'Canceled',
      unpaid: 'Payment canceled',
      wishes_changed: 'Client changed the appointment wishes',
    },
  },
  reviewsCabinet: {
    enabled: 'Collect reviews after the appointment',
    hint: 'The client rates the specialist (1–5 stars) and may add a few words — only after an appointment that took place, within 30 days. Reviews are shown on the booking page without client names. The review request goes by email to clients who agreed to messages from the salon.',
    hours: '{n} h after the appointment ends',
    visit: 'appointment {date}',
  },
  history: {
    hint: 'Who changed services, the team, schedules, permissions, clients, the loyalty program and settings, and when. Changes to appointments are in each appointment’s history.',
    actions: {
      'visits.exported': 'Appointments file downloaded',
      'counter_sale.created': 'Sale without an appointment',
      'counter_sale.cancelled': 'Sale without an appointment canceled',
      'loyalty.program.updated': 'Loyalty program changed',
      'loyalty.coupon.cancelled': 'Coupon canceled',
      'waitlist.removed': 'Client removed from the waitlist',
    },
  },
  salonProfile: {
    hours: 'Hours',
  },
  specialties: {
    names: {
      makeup: 'Makeup',
    },
  },
  push: {
    lead: 'New, moved and canceled appointments on your screen right away — even when the app is closed.',
    onLead: 'On. You will be notified about every new, moved and canceled appointment.',
  },
  shop: {
    hint: 'Products clients see on the salon page and pick up at an appointment. Prices and stock are changed in “My shop” → “Products”.',
    pieces: '{n} units',
    marketNeedsCard:
      'To sell in the Shop, pick the product’s card from the catalog — the same card for every salon selling it.',
    card: 'Catalog card',
    noCard: 'No catalog card.',
    pick: 'Pick from the catalog',
    addHint:
      'A new product is shown to clients on the salon page right away. The rest (cost, supplier, barcode) goes in “My shop” → “Products”.',
    addInvalid:
      'Enter a name, a price (e.g. 45 or 45.50) and the units in stock (or leave it empty).',
    stock: 'Units in stock (empty = not counted)',
    reservationDaysTitle: 'How long products set aside wait',
    reservationDaysHint:
      'A product set aside for an appointment waits for the client this many days after the appointment. Then the reservation expires and the units are free for others again.',
    reservationDays: 'Days after the appointment (1–90)',
    reservationDaysNow: 'Days after the appointment to collect a reserved product: {n}.',
  },
  voucherOrders: {
    waiting: 'Gift cards waiting for payment · {n}',
    item: 'Gift card',
    done: '{amount} paid. {name} already has the gift card in the app.',
    alreadyPaid: 'This gift card is already paid.',
    wasCancelled: 'The client canceled this order. Do not take the money.',
    wasExpired: 'This order has expired. The client can order a gift card again.',
  },
  vouchers: {
    title: 'Gift cards',
    hint: 'You sell a gift card in the salon and take the money as for an appointment. The client pays with it in parts until nothing is left.',
    checkTitle: 'Check a gift card',
    code: 'Gift card code',
    notFound: 'There is no gift card with this code in this salon.',
    statusCancelled: 'Canceled',
    payAmount: 'Amount to pay with the gift card',
    pay: 'Pay with gift card',
    paid: 'Paid {amount} with the gift card. {left} left.',
    uses: 'Payments with the gift card',
    noUses: 'Nothing paid with this gift card yet.',
    undoAsk: 'Undo the payment of {amount}? The amount goes back to the gift card.',
    undone: 'Payment of {amount} undone — {left} left on the gift card.',
    newTitle: 'New gift card',
    amount: 'Gift card amount',
    sell: 'Sell gift card',
    sold: 'Gift card sold. Code to write on the gift card: {code}',
    listTitle: 'Gift cards sold',
    empty: 'No gift cards sold yet.',
    activeTotal: 'Left on valid gift cards: {amount}',
    csv: 'Download gift cards CSV',
    usesCsv: 'Download gift card payments CSV',
    paymentLabel: 'How the client paid for the gift card',
    paymentHint:
      'A gift card sold for cash is added to that day\'s register ("Close out the register").',
    cancel: 'Cancel gift card',
    cancelAsk: 'Cancel gift card {code}? It can no longer be used to pay.',
    cancelled: 'Gift card {code} canceled.',
    print: 'Print gift card',
    printTitle: 'Gift card',
    printCheck: 'Scan to check what is left on the gift card',
    edit: 'Change gift card',
    edited: 'Gift card {code} changes saved.',
    noMatch: 'No gift card matches.',
    visitOpen: 'Paying with a gift card?',
    visitPaid: 'Paid with a gift card: {amount}',
    visitLeft: 'Still due for the appointment: {amount}',
    visitCovered: 'The gift card covered the whole appointment.',
  },
  waitingList: {
    title: 'Waitlist',
    hint: 'Clients waiting for an available time — the whole day or certain hours. When a time frees up, it is held for the first matching client to confirm, then offered to the next.',
    empty: 'Nobody is waiting for an available time.',
    removed: '{name} removed from the waitlist.',
  },
  guard: {
    rulePrepay: 'Pay missed appointments first (in the salon)',
    historyType: {
      cancelled: 'Canceled',
      no_show: 'No-show',
    },
    hint: 'Clients who often cancel, move or miss appointments can only book on your terms. Off by default. The appointment history at this salon from the last year counts.',
    lateOn: 'Canceling right before the appointment',
    lateMinutes: 'Later than (minutes before the appointment)',
    prepay: 'Pay for the missed appointments in the salon first',
    prepayHint:
      'There are no online payments yet: the client pays in the salon and you unblock them.',
    approvalHint:
      'Such a client books online as usual, but the appointment waits in the calendar with "⏳" until you accept it ("Accept booking") or cancel it.',
    needRule: 'Check at least one rule.',
    owes: 'Missed appointments: {sum}',
    release: 'Unblock',
    releaseOne: 'Unblock: {name}',
    releaseAsk: 'Unblock? Counting starts again; the history stays.',
  },
  happyHours: {
    hint: 'A lower price in quiet hours or shortly before the appointment. Clients see “−20%” at the available times on the booking page.',
    to: 'To (an appointment starting at this time no longer gets the discount)',
    noneMeansAll: 'Nothing checked — applies to everyone.',
    onlyNew: 'Applies to new appointments. Appointments already booked keep their price.',
    kindHoursHint: 'e.g. −20% on Tuesdays 10 AM–1 PM',
    kindLastMinuteHint: 'booked online shortly before the appointment',
    ahead: 'At most how many hours before the appointment',
    aheadHint:
      'e.g. 3 — a discount for appointments starting within 3 hours of the online booking.',
    lastMinuteAhead: 'up to {n} h before the appointment',
  },
  services: {
    color: 'Calendar color',
    whoPerformsHint: 'Clients can book the service only with the specialists checked here.',
  },
  team: {
    specialHint:
      'Different hours on one date only (e.g. Christmas Eve 9 AM–1 PM). They replace the usual hours of that day. A whole day off — add time off.',
    accessHint: {
      specialist_pro:
        'Own appointments and clients, colleagues’ calendar to view, plus the sections turned on below.',
    },
    invitationStatus: {
      revoked: 'Canceled',
    },
    permissions: {
      viewClientHistory: 'Sees client appointment history',
    },
  },
  clients: {
    privacy: 'Privacy',
    newcomersHint:
      'Clients whose first appointment at the salon was in the last 30 days — newest first. Worth making sure they come back.',
    overdueHint:
      'Regular clients (at least 3 appointments) whose usual break between appointments has already passed and who have nothing booked — the most recent first.',
    overdueNone: 'Nobody is late for their usual appointment.',
    noShows: 'No-show',
    noShowsHint:
      'Clients who missed a booked appointment at least once in the last 12 months — the most recent no-show first.',
    noShowsNone: 'Everybody came to their appointments in the last 12 months.',
    onceHint:
      'Clients who came to one appointment only (between a month and a year ago) and have nothing booked — the most recent first.',
    visits: 'Appointments',
    noVisits: 'No appointments yet.',
    sort: {
      recent: 'Latest appointment first',
      visits: 'Most appointments first',
      next: 'Nearest booked appointment',
    },
    products: {
      hint: 'Everything the client bought at appointments: {n} units. Prices as on the day of the sale; not part of the appointment revenue.',
    },
    summary: {
      completed: 'Appointments that took place',
      cancelledByClient: 'Canceled by the client',
      cancelledBySalon: 'Canceled by the salon',
      firstVisit: 'First appointment',
      lastVisit: 'Latest appointment',
      average: 'Average per appointment',
      ratings: 'Appointment ratings',
      rhythm: 'Typical days between appointments',
      favoriteService: 'Favorite service',
      favoriteStaff: 'Favorite specialist',
    },
    exportHint:
      'All clients of the salon in a file for Excel: contacts, consent, appointments, no-shows, the next appointment and what they paid.',
    eraseConfirm:
      'Name, phone, email, notes and tags will be erased for good. Appointments and prices stay in the statistics — without personal data. Erase?',
  },
  notifications: {
    types: {
      'appointment.cancelled': 'Appointment canceled',
      'appointment.product_added': 'Client added a product to the appointment',
      'visits.unclosed': 'Appointments not closed',
      'voucher.order_new': 'New gift card',
      'shop.order_cancelled': 'The client canceled an order',
    },
    visitsCount: 'Appointments: {n}',
    unclosedHint: 'Open the appointment and mark “Paid” or “No-show”.',
    lowStock: '{stock} units left (level {threshold})',
    openVisit: 'Open the appointment',
    monthly: {
      visits: 'Appointments',
      payout: 'Payout',
    },
    settings: {
      morningSummary:
        'Plan of the day at 8:30 AM — appointments, new clients, drinks, products to prepare (each specialist gets their own day)',
      unclosedVisits: 'At 10:00 PM — today’s appointments that are not closed',
      shopOrders: 'A new shop order, and an order canceled by the client',
      syncFailure: 'Sync with Base failed twice in a row (owner, also by email)',
      monthlySummary:
        'Summary of the month on the 1st at 9:00 AM — revenue, payouts, no-shows (owner, also by email)',
      masterStatement:
        'A statement for each specialist on the 1st at 9:00 AM — only their appointments and payout (also by email)',
      noShowRebookOffer: '“Offer a new time” button on a “No-show” appointment',
      noShowRebookOfferHint:
        'The client gets one email “Book a new date” with the booking link — once per appointment.',
      tillDifference: '“Close out the register”: warn when the cash or card difference is over',
    },
  },
  statement: {
    hint: 'Your appointments and payout for the chosen month — the same numbers as “Team payouts” in the report.',
    visits: 'Appointments',
    payout: 'Payout',
    empty: 'No appointments this month.',
  },
  tillCheck: {
    card: 'Card reader — total of the day (optional)',
    cardLine: 'Card reader: {counted}, card payments: {expected}',
    cashWarning: 'Note: the cash differs by {sum} — more than {limit}. Check the register.',
    cardWarning:
      'Note: the card reader differs by {sum} — more than {limit}. Check the card payments.',
    hint: 'Only a warning — the register and the appointments do not change.',
  },
  share: {
    embedHint:
      'Paste this code into your website before </body>. A "Book an appointment" button appears in the corner and booking opens in a window — the client stays on your site.',
    qrScan: 'Scan to book an appointment',
    qrHint:
      'For a mirror, the counter, the door or a business card. Clients scan it with their phone and see available times right away. PNG for Canva and print shops, SVG stays sharp at any size.',
    staffQrHint:
      'For the specialist’s mirror or business card: after scanning, the client books with this very person, and the report’s “Where they came from” shows the appointments from each code.',
  },
  wishes: {
    settingsHint:
      'The last, optional booking step — the client answers with one tap or skips it. The specialist sees the answers on the appointment.',
    askMood: 'How the client wants to spend the appointment (chat, quiet, rest)',
    photosAskHint:
      'When booking: “Show what you want” — e.g. a haircut from a photo. The specialist sees them in the appointment; they are deleted 90 days after it.',
  },
  settings: {
    postalCodeInvalid: 'Check the ZIP code.',
    address: 'Street address, apt/suite',
    postalCode: 'ZIP code',
    lead: 'Earliest: minutes before the appointment',
    reminder: 'Reminder email before the appointment',
    waitlistHold: 'Waitlist: time for the first person',
    waitlistHoldOff: 'Do not hold — email everyone the available times',
    timeZoneHint: 'Working hours, appointments and emails use the time of this zone.',
    brandColor: 'Brand color',
    rebookTitle: 'Time for the next appointment',
    rebookOn: 'Send clients a “Time for your next appointment?” reminder',
    rebookDays: 'Days after the last appointment',
    rebookHint:
      'One email after each appointment, from the salon, with a link to book the same specialist. Only to clients who agreed to the salon’s messages and have nothing booked ahead. Every email has an unsubscribe link.',
    sections: {
      rebook: 'Appointment reminders and emails',
    },
  },
  loyalty: {
    payBonus: 'Pay with rewards (available: {amount})',
    bonusTender: 'Rewards',
    spendCap: 'Maximum share of an appointment paid with rewards (%)',
    spendOn: 'What rewards can pay for',
    cashback: 'Rewards (% of the amount paid)',
    tiersHint:
      'E.g. Standard, Silver, Gold, VIP — you choose the names and thresholds. A tier is counted from paid appointments or the amount paid over the last days; each tier can have its own discount.',
    tierBasisVisits: 'the number of paid appointments',
    tierThresholdVisits: 'From (appointments)',
    tierNextVisits: 'Appointments left to “{name}”: {count}',
    bonusRules: 'Extra rewards',
    bonusRulesHint:
      'E.g. ×2 on Monday–Wednesday at one specialist, to fill quiet days. Rules do not add up: a paid appointment gets the best one. The day is taken in the salon time zone.',
    bonusStaff: 'Specialists (none checked = all)',
    bonusDays: 'Days (none checked = every day)',
    bonusWithinAny: 'any appointment',
    appOnlyHint: 'Only clients who book in the app earn rewards.',
    enabledHint: 'Clients collect stamps or points for paid appointments.',
    stampsHint: 'A paid appointment = a stamp. After a reward is taken, the card starts again.',
    stampsPerVisit: 'Stamps per appointment',
    minSpend: 'Minimum appointment amount ({currency})',
    minSpendHint: 'Cheaper appointments earn nothing. 0 — every appointment.',
    maxDiscount: 'Maximum discount per appointment (%)',
    stacking: 'Several discounts can be combined on one appointment',
    archive: 'Remove from catalog',
    type_earn: 'Earned for an appointment',
    type_redeem: 'Rewards payment',
    programOff: 'The program is off. Turn it on in “Loyalty program”.',
    coupon_cancelled: 'canceled',
  },
  legal: {
    hint: 'Clients accept these texts when booking. Online booking cannot be turned on without them.',
  },
  products: {
    hint: 'Products you sell at the appointment (pomade, shampoo…). A sale is noted in the card of an appointment that took place; it does not change the appointment price, points or discounts.',
    soldHint: 'Not part of the appointment price, points or discounts.',
    pieces: 'units',
    stockNew: 'In stock (units, empty — not counted)',
    wrongStock: 'Enter a number of units from 0 to 100,000 or leave it empty.',
    wrongPieces: 'Enter a number of units from 1 to 100,000.',
    stockLeft: '{n} units left',
    stockHeld: 'set aside for clients: {n}',
    sold30: 'Sold in 30 days: {n} units',
    lowNew: 'Running low at (units, empty — no warning)',
    deliveryHint:
      'Write how many units came from the supplier — we add them to the stock in one step. The products to order already have the suggested numbers; an empty field — that product was not in the delivery.',
    deliverySave: 'Receive the delivery ({n} units)',
    deliveryEmpty: 'Enter how many units came.',
    deliveryDone: 'Delivery received: {pieces} units, products: {products}.',
    orderPieces: '{n} units',
    stockValue: 'Stock value: {amount} ({n} units) — at selling prices.',
    cost: 'Cost',
    toHandTotal: 'Total: {amount} — paid at the appointment',
    toHandAfterCame: 'You can hand it over once the appointment is marked “Arrived”.',
    costNew: 'Cost (empty — not written)',
    stockCostValue: 'At cost: {amount}.',
    historyKinds: {
      stocktake: 'Inventory count',
    },
    historyRow: '{change} units → {after}',
    writeOffQuantity: 'How many units',
    writeOffHint:
      'Write-off: units used in the salon, damaged or lost — we take them from the stock and note them in the history (in “History”).',
    restockHint:
      'Delivery: enter how many units arrived and “Receive” — they are added to the stock.',
    stocktake: 'Inventory count',
    stocktakeTitle: 'Inventory count',
    stocktakeWas: 'in the system: {n} units',
    stocktakeMissing: '{n} units missing',
    stocktakeExtra: '{n} units extra',
    stocktakeSave: 'Save the inventory count',
    stocktakeSame: 'Nothing has changed — enter how many units are on the shelf.',
    stocktakeDone:
      'Inventory count saved: products changed: {changed}, {missing} units missing, {extra} units extra.',
    stockCsvHint:
      'All products: price, in stock, runs low at, what to order, the cost and how many were sold in 30 days — for ordering from the supplier.',
    lowHint:
      '“Running low at” — how many units is already few; the product gets the “Running low” mark.',
    stockHint:
      'An empty “In stock” field means the units are not counted. A sale at an appointment lowers the stock, removing the sale puts it back.',
  },
  reports: {
    turnover: 'Revenue',
    ownerEarningsNote: 'revenue − commissions',
    rankingHint: 'By completed appointments, then revenue.',
    ownHint: 'You see only your own appointments.',
    paidCount: 'paid appointments: {n}',
    completed: 'Completed appointments',
    cancelled: 'Canceled',
    onlineShare: '{n}% of appointments',
    revenueNote:
      'Revenue is paid appointments after loyalty discounts. An appointment counts on the day it took place.',
    empty: 'No appointments in this period.',
    colCancelled: 'Canceled',
    dayVisits: 'appointments: {n}',
    payoutCsvHint:
      'For the accountant: every specialist with an appointment in the period — appointments, revenue, commission, tips and the total payout.',
    productsCsvHint:
      'For the accountant: every product sold at the appointments of this period — date, specialist, quantity, price and total.',
    tillCsv: 'Register CSV',
    tillCsvHint:
      'Cash in, cash out and register closeouts of this period — a cash log for the accountant (Excel)',
    csvHint:
      '“Download CSV” — every appointment of this period for the accountant (no client contacts); opens in Excel.',
    compared:
      'Change in % — compared with the same number of days before ({from} – {to}: {revenue}, completed appointments: {visits}).',
    occupancyPerHourHint:
      'Per working hour — what paid appointments of the period brought, divided by the hours of the schedule.',
    occupancyHint:
      'Occupancy is the share of scheduled working hours (without time off and blocked time) taken by appointments, including ones the client did not come to. Canceled appointments do not count.',
    ratingsHint:
      'Average of the reviews of appointments in this period (including ones written later). Reply to reviews on the “Reviews” tab.',
    rebooking: 'Next appointment booked',
    rebookingHint:
      'How many clients who came in this period already have another appointment after their last one (with any specialist). Per specialist — clients whose last appointment was with them.',
    newcomersCount: 'new: {clients} · came back: {returned} · have an appointment booked: {booked}',
    newcomersHint:
      'Clients whose first appointment at the salon was in this period: how many came again (to any specialist), and how many of the rest already have an appointment booked. By specialist — clients whose first appointment was with them.',
    overdueClientsHint:
      'Regular clients of the salon (at least 3 appointments) whose usual break between appointments has passed and who have nothing booked — as of today, whatever the period.',
    noShowClients: 'No-shows: {n}',
    noShowClientsList: 'Show the no-shows',
    noShowClientsHint:
      'Clients of the salon who missed a booked appointment at least once in the last 12 months — as of today, whatever the period.',
    onceClientsHint:
      'Clients of the salon who came to one appointment only (between a month and a year ago) and have nothing booked — as of today, whatever the period.',
    returnIntervalCount:
      'days between appointments: usually {median} · on average {average} · returns: {n}',
    returnIntervalHint:
      'Days between two appointments in a row of the same client (on different days) when the later one was in this period. “Usually” is the median. By specialist — returns to them. Helps choose after how many days to send “Time for your next appointment”.',
    marketingHint:
      'How many clients who came in this period agreed to get messages from the salon (latest answer is “yes”). New — first consent in this period. Clients check the box when booking and unsubscribe with the link in a message.',
    unbooked: 'Services without appointments',
    unbookedHint:
      'Bookable services nobody booked in this period (canceled appointments do not count). Worth checking their price, description or photos — or hiding them in “Services”.',
    channelsHint:
      'Where clients came to the booking page from in this period (online bookings only). "new" — clients whose first appointment at the salon this was. The QR codes of the salon and of the specialists: "Settings" → "Instagram and your website".',
    channelCatalogue: 'Salon catalog',
    channelUnknown: 'Unknown (older appointments)',
    channelVisits: 'appointments: {n}',
    noticeCancelled: 'canceled: {n}',
    noticeHint:
      'How far ahead clients canceled their appointments in this period (cancellations by the salon do not count). Many last-minute cancellations — consider turning on “Cancellation protection” in the settings.',
    leadHint:
      'How many days before the appointment clients booked (appointments that were not canceled). Helps decide how far ahead to open the schedule. Appointments written down after the fact do not count.',
    topClientsHint:
      'Up to 10 clients who brought the most in this period (paid appointments), then came most often. Click a name to open the client’s card.',
    busyHoursHint:
      'How many appointments start at each hour on each day of the week (canceled ones left out). A darker box means more appointments. Helps plan the schedule and happy hours.',
    tipsHint:
      'Tips noted on appointments that took place. They are not part of the salon’s revenue — the salon decides how to share them.',
    productsRow: '{n} units · {amount}',
    writeOffs: 'Written off: {amount} ({n} units)',
    margin: 'Margin: {amount} ({n} units with a cost: sales {sales}, cost {cost})',
    writeOffsHint:
      'Units used in the salon, damaged or lost in this period — at today’s sale prices.',
    deliveries: 'Deliveries to stock: {n} units',
    deliveriesPieces: '{n} units',
    deliveriesRow: '{n} units · cost {amount}',
    deliveriesCost: 'Total at cost: {amount}',
    deliveriesHint:
      'Units received with “Delivery” in this period. Amounts at today’s cost; products without a cost are not in the total.',
    stocktakes:
      'Inventory count differences: {missing} units missing ({missingAmount}), {extra} units extra ({extraAmount})',
    stocktakesMissing: '{n} units missing · {amount}',
    stocktakesExtra: '{n} units extra · {amount}',
    stocktakesHint:
      'What the inventory counts of this period found: how many units were missing from the shelf and how many more than written. Amounts at today’s sale prices.',
    idleProducts: 'Not selling: {n} units ({amount})',
    idleProductsItem: '{n} units · {amount}',
    idleProductsHint:
      'Counted products on the shelf that were not sold at any appointment of this period. Units are today’s stock, amounts at today’s sale prices.',
    vouchersTitle: 'Gift cards',
    vouchersSold: 'Gift cards sold: {n} ({amount})',
    vouchersPaid: 'Paid with gift cards: {amount} (payments: {n})',
    vouchersLeft: 'Left on valid gift cards today: {amount}',
    vouchersExpired: 'Lost on gift cards that ran out: {amount} (gift cards: {n})',
    vouchersHint:
      'Gift cards sold in this period (canceled ones left out) and payments with gift cards in this period. The salon gets the money for a gift card when it is sold — paying with a gift card is not new income.',
    productsHint:
      'Products sold at the appointments of the period. Not part of the appointment revenue; the commission on products is counted separately.',
    tipsVisits: 'appointments with a tip: {n}',
    commissionsHint:
      "Services — a percentage of what the specialist's paid appointments brought (price after discounts). Products — a percentage of the products sold at their appointments. Tips are not included. The amounts are in “Team payouts”.",
    colPayout: 'Payout',
    payoutTotal: 'Total payout (commissions and tips): {amount}',
    discountRow: '{amount} · appointments: {n}',
    discountHint:
      'How much the salon gave away in discounts on the paid appointments of this period. The revenue in the report is already after them.',
    tillCloses: 'Register closeouts',
    tillClosesHint:
      'Days whose register was closed out in "Register": the cash counted and what should have been there (appointments paid in cash plus cash in minus cash out). Minus — cash was missing.',
    counterSale: 'Sale without an appointment',
    paymentsHint:
      'Paid appointments by the payment method marked with "Paid". "Not given" — appointments without a method.',
  },
  shipping: {
    cancelled: 'Canceled',
  },
  shopOrders: {
    tabOpen: 'Ready for pickup',
    tabDone: 'Picked up and canceled',
    emptyDone: 'Nothing was handed over or canceled in the last 30 days.',
    openVisit: 'Open appointment',
    pickup: 'Ordered after the appointment',
    cancelled: 'Canceled',
    headerLink: 'Orders ready for pickup: {count} ›',
  },
  shopIntegrations: {
    feedHint: 'Send your product file: CSV (e.g. from Excel) or XML for Google Merchant.',
    nothingAutomatic: 'Nothing is shown to clients by itself — only the products you check.',
    inventory: 'Catalog',
    noInventory: 'Your Base has no catalog yet — add one in Base and open this again.',
    noPriceGroup:
      "This catalog has no price group in the salon's currency — add one in Base or choose another catalog.",
    noWarehouse: 'This catalog has no warehouse — add one in Base or choose another catalog.',
    chooseInventory: 'Choose a catalog',
    tickAll: 'Check all with a price',
    untickAll: 'Uncheck all',
    pieces: '{n} units',
    inCatalogue: 'in the catalog',
    importTicked: 'Import checked ({n})',
    noneTicked: 'Nothing is checked — check products with a price.',
    ordersOn: 'On: products set aside for an appointment go to Base as orders.',
  },
};
