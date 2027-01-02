import type { American } from '../americanWords';
import type { Dictionary } from './pl';

/** The words of a salon in the USA that differ from `en`. Taxes and legal texts are not here. */
export const enUS: American<Dictionary> = {
  salonCountry: {
    currencyLocked:
      'The salon already has prices, appointments or other amounts in {currency}. Choose a country with the same currency. Another currency needs a separate salon.',
  },
  reminder: {
    title: 'Close out your day',
    missing: 'Appointments without a payment method: {n}',
    now: 'Close out now',
    pending: '{name} hasn’t closed out the day',
    cover: 'Close out for them?',
    day: 'Close out {date}',
    strip: '{date} not closed out',
    settle: 'Close out',
  },
  accounting: {
    auto: 'Appointments close automatically 30 minutes after they end',
    till: 'Register',
    visits: 'Appointments',
    unfinished: 'Appointment still open',
    tips: 'Tips from the register',
    markOne: 'mark {n} appointment',
    markFew: 'mark {n} appointments',
    markMany: 'mark {n} appointments',
    done: '✓ closed out',
    pending: '✕ not closed out',
    cover: 'Close out for {name} ›',
    split: 'Split services and products',
    products: 'Products',
    empty: 'No appointments on this day',
    mode: 'Who closes out the day',
    countHint:
      'In the evening the owner or a manager enters the cash and the end-of-day register report (Z report). Specialists do not count the cash.',
    noCount: 'No need to count the cash in the register.',
    cameNot: 'Client was a no-show',
    noShowHint:
      'Client did not show up? The owner or a manager can change a completed appointment.',
    counted: 'How much cash is in the register?',
    app: 'From appointments',
  },
  checkout: {
    terminal: 'Card · reader',
    voucher: 'Gift card',
    ask: 'Pay {name} in cash from the register?',
    paidBonus: 'Paid with rewards',
    paidTips: 'Tips paid from the register',
    code: 'Gift card code',
    invalidVoucher: 'Check the gift card code, expiry and balance.',
    needCame: 'Extra services, products and rewards: after you mark that the client came.',
    onVoucher: '{amount} on the gift card',
    topUp: '{amount} still due',
    voucherEmpty: 'There is nothing left on this gift card.',
    voucherChanged: 'The gift card balance has changed. Check it and press again.',
    partVoucher: 'Pay part with a gift card',
    rest: 'Still due: {amount}',
  },
  shipping: {
    cancelled: 'Canceled',
  },
  mySpace: {
    noClients: 'Clients will appear here after their first appointment with you.',
    noTimes: 'You have no available time for this service that day.',
    bookHint: 'The client will get an email confirming the appointment.',
    booked: '{name}: appointment on {date}, {time}.',
  },
  businessMenu: {
    reservationDays: 'Days after the appointment (1–90)',
    orders: {
      tabOpen: 'Ready for pickup',
      emptyDone: 'Nothing was handed over or canceled in the last 30 days.',
      cancelled: 'Canceled',
      afterVisit: 'after the appointment',
      forVisit: 'For an appointment',
      visit: 'Appointment',
      visitStaff: 'appointment specialist',
      visitPayment:
        'Give the product to the client. The amount will be added to the appointment bill.',
      shopPayment: 'Payment is separate from the appointment. No specialist commission applies.',
      quantity: '{n} units',
    },
  },
  signIn: {
    sentToInviteEmail:
      'Text messages are not turned on yet — the code went to the email in your invitation.',
  },
  salonProfile: {
    hours: 'Hours',
  },
  setup: {
    steps: {
      online: 'Turn on online booking',
    },
  },
  clientsNow: {
    hint: 'This is how the salon looks in the catalog and on the booking page — by the team’s hours, special days, time off and salon-wide blocks.',
  },
  tillCheck: {
    card: 'Card reader — total of the day (optional)',
    cardLine: 'Card reader: {counted}, card payments: {expected}',
    cashWarning: 'Note: the cash differs by {sum} — more than {limit}. Check the register.',
    cardWarning:
      'Note: the card reader differs by {sum} — more than {limit}. Check the card payments.',
    hint: 'Only a warning — the register and the appointments do not change.',
  },
  day: {
    waiting: 'on the waitlist',
    voucher: 'Gift card',
    bonusTender: 'Rewards',
    empty: 'No appointments on this day.',
    visits: 'Appointments',
    everyone: 'All appointments',
    tillOwn: 'your appointments only',
    tillUnclosed: 'The register for {day} was not closed out.',
    tillClose: 'Close out the register',
    tillExpected: 'Cash for appointments this day: {sum}',
    tillCounted: 'Cash in the register ({currency})',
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
  week: {
    total: 'Appointments this week: {n}',
    visits: 'appointments: {n}',
    free: 'No appointments',
    hint: 'Tap a day to open its appointments.',
  },
  visit: {
    cancelledBy: 'Who is canceling?',
    rebookOffer: {
      send: 'Offer a new time',
      hint: 'The client gets an email “Book a new date” with the booking link.',
      sent: 'The new time was offered.',
      unavailable: 'A missed appointment and a client email address are required.',
    },
    coupons: {
      hint: 'A coupon lowers the appointment’s price — use it before “Paid”.',
      toPay: 'Amount due: {amount}',
      applied: 'Discount added to the appointment.',
      removed: 'Discount taken off the appointment.',
      error: {
        notCombinable:
          'The salon does not combine discounts — another one is already on the appointment.',
        noDiscount: 'The maximum discount for an appointment is reached.',
        notActive: 'This coupon is already used or canceled.',
        notChangeable: 'This appointment cannot be changed any more (e.g. it is paid).',
      },
    },
    status: {
      cancelled: 'Canceled',
    },
    firstVisit: 'First appointment',
    birthdayToday: 'Birthday on the appointment day',
    sms: 'Text message',
    markCame: 'Arrived',
    markNoShow: 'No-show',
    reverseWithTip: 'This will reverse the payment, tip and changes to the rewards balance.',
    reversePayment: 'This will reverse the payment and changes to the rewards balance.',
    paidHint: 'A paid appointment earns the client loyalty stamps or points.',
    paymentMethodHint:
      'How the client paid — for the report and the register total. You can skip it.',
    tipHint:
      'Only for the report and the day’s register — not part of the appointment price. An empty field removes the tip.',
    paymentMethods: {
      bonusy: 'Rewards',
    },
    notStarted: '"Arrived" and "No-show" can be marked once the appointment has started.',
    cancel: 'Cancel the appointment',
    moved: 'The appointment has been moved. The client gets an email if they gave one.',
    cancelAsk: 'Cancel this appointment?',
    cancelTooLate:
      'It has been 12 hours since the appointment started. Only the owner can cancel it.',
    badReason: 'Enter the reason for canceling.',
    cancelled: 'The appointment has been canceled. Coupons went back to the client.',
    cancelReasonLabel: 'Reason for canceling',
    noTimes: 'No available times on this day.',
    bonusReturned: 'Rewards of {amount} will go back to the client.',
    missedYes: 'Yes, no-show',
    soldFirst:
      'Products were sold at this appointment. Remove them first (if the appointment is paid, undo the payment before that).',
  },
  clients: {
    guard: {
      rules: {
        prepay: 'Pay for missed appointments at the salon',
      },
      owes: 'Missed appointments: {sum}',
      release: 'Unblock',
      releaseAsk: 'Unblock? Counting starts again, the history stays.',
      history: {
        cancelled: 'Canceled',
        no_show: 'No-show',
      },
    },
    sortRecent: 'Latest appointment',
    sortVisits: 'Most appointments',
    newcomersHint:
      'Clients whose first appointment at the salon was in the last 30 days — newest first. Worth making sure they come back.',
    overdueHint:
      'Regular clients (at least 3 appointments) whose usual break between appointments has already passed and who have nothing booked — the most recent first.',
    overdueNone: 'Nobody is late for their usual appointment.',
    missed: 'No-show',
    missedHint:
      'Clients who missed a booked appointment at least once in the last 12 months — the most recent no-show first.',
    missedNone: 'Everybody came to their appointments in the last 12 months.',
    onceHint:
      'Clients who came to one appointment only (between a month and a year ago) and have nothing booked — the most recent first.',
    csvHint:
      'All clients of the network in a file for Excel: contacts, consents, appointments, no-shows, the next appointment and what they paid. The download is written to the change history.',
    completed: 'Completed appointments: {count}',
    cancelledByClient: 'Canceled by the client: {count}',
    average: 'Average per appointment: {amount}',
    upcoming: 'Upcoming appointments',
    history: 'Appointment history',
    productsHint:
      'Everything the client bought at appointments: {n} units. Price as on the day of sale; not counted in appointment revenue.',
    noVisits: 'No appointments in this salon.',
    ownOnly: 'You see only your own appointments with this client.',
    bonuses: 'Loyalty program',
    bonus: {
      programOff:
        'The program is turned off — rewards cannot be taken. Turn it on in “Loyalty program”.',
      noRewards: 'There are no rewards in the catalog — add them in “Loyalty program”.',
      redeemed: 'Coupon issued: {code}. The client shows it at the appointment.',
      cancelled: 'Coupon canceled, the balance went back to the client.',
      notEnough: 'The rewards balance is not high enough.',
      disabled: 'The loyalty program is turned off.',
    },
    status: {
      cancelled: 'Canceled',
    },
  },
  touch: {
    free: 'Available time',
    visit: 'New appointment',
  },
  blocks: {
    visitsTitle: 'There are already appointments here',
    visitsText:
      'Appointments booked at this time: {count}. They will stay in the calendar unchanged.',
    visitsTextUnknown:
      'There are appointments booked at this time. They will stay in the calendar unchanged.',
    repeatHint: 'The same time every week. Days that already have appointments stay free.',
  },
  notifications: {
    dayLoadError: 'Could not load appointments for this day.',
    openVisits: {
      title: 'Close appointments',
      empty: 'All appointments are closed.',
      loadError: 'Could not load the appointments that are not closed.',
      count: {
        one: '{n} appointment not closed',
        few: '{n} appointments not closed',
        many: '{n} appointments not closed',
        other: '{n} appointments not closed',
      },
    },
    alerts: {
      payout: 'Payout: {sum}',
      orderCancelled: 'The client canceled an order',
      productAdded: 'Client added a product to the appointment',
      visitsCount: 'Appointments: {n}',
      stockLevel: '{stock} units left (level {threshold})',
    },
    kind: {
      created: 'New appointment (salon)',
      rescheduled: 'Appointment moved',
      cancelled: 'Appointment canceled',
    },
  },
  schedule: {
    note: 'Reason (e.g. vacation)',
    added: 'Time off saved. Clients will not see available times on those days.',
    weekSaved: 'Working hours saved. Clients see the new available times.',
    absence: 'Day off or vacation',
  },
  staffProfile: {
    names: {
      makeup: 'Makeup',
    },
    activeOff: 'Turned off — clients do not see them. Schedule and appointments stay.',
    created:
      'Specialist added. Set their working hours — without them clients see no available times.',
  },
  newVisit: {
    open: '+ New appointment',
    title: 'New appointment',
    noTimes: 'No available times on this day. Choose another day.',
    walkIn: 'The client has already been — entering the appointment afterwards',
    walkInHint:
      'An appointment from today or yesterday is saved as "Took place". The client gets no email.',
    save: 'Save the appointment',
    problem: {
      taken: 'This specialist already has an appointment at this time. Choose another time.',
      tooLongAgo: 'Only an appointment from today or yesterday can be entered afterwards.',
      notStarted: 'This time has not come yet — book such an appointment the usual way.',
      forbidden: 'You may not book this appointment. Ask the salon owner.',
    },
  },
  waitlist: {
    title: 'Waitlist',
    hint: 'They want an appointment on this day. When a time becomes free they get an email and can book it themselves.',
    book: '+ New appointment',
    bookFor: 'New appointment for: {name}',
    removed: '{name} removed from the waitlist.',
  },
  products: {
    listHint:
      'Products you sell at the appointment (pomade, shampoo…). A sale is noted in the card of an appointment that took place.',
    stockIn: 'In stock (units, empty — not counted)',
    stockInvalid: 'Enter the number of units or leave it empty.',
    stockLeft: '{n} units left',
    stockHeld: 'set aside for clients: {n}',
    sold30: 'Sold in 30 days: {n} units',
    lowIn: 'Running low at (units, empty — no warning)',
    deliveryHint:
      'Write how many units came from the supplier — we add them to the stock in one step. The products to order already have the suggested numbers; an empty field — that product was not in the delivery.',
    deliverySave: 'Receive the delivery ({n} units)',
    deliveryDone: 'Delivery received: {pieces} units, products: {products}.',
    deliveryInvalid: 'Write the number of units (at least 1) or leave it empty.',
    orderPieces: '{n} units',
    stockValue: 'Stock value: {amount} ({n} units) — at selling prices.',
    cost: 'Cost',
    costNew: 'Cost (empty — not written)',
    stockCostValue: 'At cost: {amount}.',
    historyKinds: {
      stocktake: 'Inventory count',
    },
    historyRow: '{change} units → {after}',
    writeOffQuantity: 'How many units',
    restockIn: 'How many units arrived',
    stocktake: 'Inventory count',
    stocktakeTitle: 'Inventory count',
    stocktakeWas: 'in the system: {n} units',
    stocktakeMissing: '{n} units missing',
    stocktakeExtra: '{n} units extra',
    stocktakeSave: 'Save the inventory count',
    stocktakeDone:
      'Inventory count saved: products changed: {changed}, {missing} units missing, {extra} units extra.',
    stockCsvHint:
      'All products: price, in stock, runs low at, what to order, the cost and how many were sold in 30 days — for ordering from the supplier.',
    reserved: 'Clients have units of this product reserved. Cancel its reservations first.',
    toHandTotal: 'Total: {amount} — paid at the appointment',
    toHandAfterCame: 'You can hand it over once the appointment is marked “Arrived”.',
  },
  reports: {
    turnover: 'Sales',
    ownHint: 'You see only your own appointments.',
    paidCount: 'paid appointments: {n}',
    completed: 'Completed appointments',
    cancelled: 'Canceled',
    onlineShare: '{n}% of appointments',
    unbooked: 'Services without appointments',
    unbookedHint:
      'Bookable services nobody booked in this period (canceled appointments do not count). Worth checking their price, description or photos — or hiding them in “Services”.',
    channelsHint:
      'Where clients came to the booking page from (online bookings only). "new" — their first appointment at the salon. QR codes of the salon and specialists: "Booking link".',
    channelCatalogue: 'Salon catalog',
    channelUnknown: 'Unknown (older appointments)',
    channelVisits: 'appointments: {n}',
    noticeCancelled: 'canceled: {n}',
    noticeHint:
      'How far ahead clients canceled their appointments in this period (cancellations by the salon do not count). Many last-minute cancellations — consider turning on “Cancellation protection” in the settings.',
    leadHint:
      'How many days before the appointment clients booked (appointments that were not canceled). Helps decide how far ahead to open the schedule. Appointments written down after the fact do not count.',
    rowCancelled: 'canceled: {n} ({split})',
    csvHint: 'Every appointment of this period for the accountant (no client contact details).',
    csvHintPhone:
      'Every appointment of this period for the accountant (no client contacts) — send it by email or save it to notes.',
    payoutCsvHint:
      'Every specialist with an appointment in the period — revenue, commission, tips and the total payout — for the accountant.',
    productsCsvHint:
      'Every product sold at the appointments of this period — date, specialist, quantity and total — for the accountant.',
    tillCsv: 'Register CSV',
    tillCsvHint:
      'Cash in, cash out and register closeouts of this period — a cash log for the accountant.',
    empty: 'No appointments in this period.',
    note: 'Revenue is paid appointments after loyalty discounts.',
    byDayHint:
      'Revenue from paid appointments and the number of appointments each day; bold — the best day. Tap a day to open it in the calendar.',
    weekdayVisits: 'appointments: {n}',
    occupancyPerHourHint:
      'Per working hour — what paid appointments of the period brought, divided by the hours of the schedule.',
    occupancyHint:
      'The share of scheduled working hours (without time off and blocked time) taken by appointments. Canceled appointments do not count.',
    ratingsHint:
      'Average of the reviews of appointments in this period. Reply to reviews in “Reviews”.',
    rebooking: 'Next appointment booked: {n}%',
    rebookingHint:
      'Clients of this period who already have another appointment (with any specialist).',
    newcomersCount: 'new: {clients} · came back: {returned} · have an appointment booked: {booked}',
    newcomersHint:
      'Clients with their first appointment in this period: how many came again and how many have an appointment booked.',
    overdueClientsHint:
      'Regular clients of the salon (at least 3 appointments) whose usual break between appointments has passed and who have nothing booked — as of today, whatever the period.',
    noShowClients: 'No-shows: {n}',
    noShowClientsList: 'Show the no-shows',
    noShowClientsHint:
      'Clients of the salon who missed a booked appointment at least once in the last 12 months — as of today, whatever the period.',
    onceClientsHint:
      'Clients of the salon who came to one appointment only (between a month and a year ago) and have nothing booked — as of today, whatever the period.',
    returnIntervalHint:
      'Days between appointments in a row of the same client. “Usually” is the median.',
    marketingHint:
      'Clients of this period who agreed to messages from the salon (they check it when booking).',
    topClientVisits: 'appointments: {n}',
    busyHoursHint:
      'The hours most appointments start at (canceled ones left out). The full table is in “Reports” in the dashboard.',
    tipsRow: '{amount} · appointments with a tip: {n}',
    discountRow: '{amount} · appointments: {n}',
    discountHint:
      'How much the salon gave away in discounts on the paid appointments of this period. The revenue in the report is already after them.',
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
      'Products sold at the appointments. Not part of the appointment revenue or the commissions.',
    commissionsHint:
      "A percentage of what the specialist's paid appointments brought (price after discounts). Tips are not included.",
    payoutTotal: 'Total payout (with tips): {amount}',
    tillCloses: 'Register closeouts · total difference: {sum}',
    tillClosesNonCash: 'not in cash {sum} — check with the card reader',
    tillClosesHint: 'Days whose register was closed out. Minus — cash was missing.',
    paymentsRow: '{amount} · appointments: {n}',
  },
  team: {
    products: 'From products',
    rates: 'services {services} · products {products}',
    productExample: 'Products for {price}: specialist gets',
    hint: 'They sign in to the app with a code from the email or text message — no password, no sign-up.',
    cancelled: 'Invitation canceled.',
    removeConfirm: 'Remove {name}? Access ends at once; appointments stay in the calendar.',
  },
  clientPrivacy: {
    title: 'Privacy',
    confirm:
      'Name, phone, email, notes and tags will be erased for good. Appointments and prices stay in the statistics — without personal data. Erase?',
    erased: 'Client data erased. Appointments kept in the statistics: {n}.',
    upcoming: 'The client has upcoming appointments — cancel them first, then erase the data.',
  },
  rights: {
    names: {
      viewClientHistory: 'Sees client appointment history',
      sellVouchers: 'Can sell gift cards',
    },
  },
  salon: {
    address: 'Street address, apt/suite',
    postalCode: 'ZIP code',
    badAddress: 'Enter the street address.',
    badPostalCode: 'Enter the ZIP code.',
    lead: 'Minimum notice: minutes before the appointment',
    map: 'Place on the catalog map',
    mapHint:
      'Optional. In Google Maps, press and hold on the salon — the coordinates appear in the search box (e.g. 30.26720, -97.74310). Copy them here.',
    badCoordinates: 'Enter two numbers separated by a comma, e.g. 30.26720, -97.74310.',
    notOnMap:
      'The salon is not on the catalog map yet — without coordinates clients see it only in the list.',
    timeZoneHint: 'Working hours, appointments and emails use the time of this zone.',
  },
  services: {
    copyHint:
      'The copy keeps the description, category, color and specialists (with their prices). It is created only after “Save”.',
    newCategoryPlaceholder: 'e.g. Coloring',
    newServiceHint: 'Set the calendar color in the web dashboard.',
    inUse:
      '“{name}” already has appointments, rewards or coupons — it cannot be deleted. Hide it instead: “Change” and uncheck “Bookable online”.',
    photosAskHint:
      'When booking: “Show what you want” — e.g. a haircut from a photo. The specialist sees them in the appointment; they are deleted 90 days after it.',
  },
  happyHours: {
    hint: 'A lower price on chosen days and hours — e.g. −20% on Tuesdays 10 AM–1 PM to fill quiet hours. Clients see “−20%” at the available times.',
    lastMinuteHours: 'Hours before the appointment',
    lastMinuteSummary: 'Last Minute · up to {hours} h before the appointment',
    staffHint: 'Nothing checked — for every specialist.',
    onlyNew: 'Applies to new appointments. Appointments already booked keep their price.',
  },
  loyalty: {
    editor: {
      on: 'Clients earn and spend rewards',
      off: 'Earning and spending rewards are disabled',
      earnHint: 'Which services earn rewards and what percentage of the amount paid.',
      zero: 'No rewards',
      group: 'Rewards group',
      example: 'Appointment for {price} → client earns {bonus}',
      spend: 'Where clients can pay with rewards',
      spendHint: 'What clients can spend their rewards on.',
      allow: 'Allow payment with rewards',
      cap: 'Max. share of appointment',
      expiry: 'Rewards validity',
      visits: 'Number of appointments',
      tierExample: '{name} ({threshold}) → a {price} appointment costs {paid} after the discount.',
      promos: 'Promotions: more rewards',
      promoHint:
        'Offer extra rewards on specific days, with selected specialists or for regular appointments. Only the best matching offer applies.',
      promoExample: 'Appointment for {price} → {total} instead of {base}',
      quietHint: 'Double rewards Monday to Wednesday',
      specialistHint: 'Double rewards with a chosen specialist',
      saturdayHint: 'Triple rewards on Saturdays',
    },
    payBonus: 'Pay with rewards (available: {amount})',
    spendCap: 'Maximum share of an appointment paid with rewards (%)',
    spendOn: 'What rewards can pay for',
    cashback: 'Rewards (% of the amount paid)',
    hint: 'Clients collect stamps or points for paid appointments and exchange them for rewards. The salon covers the program’s discounts.',
    offHint:
      'Clients collect nothing right now. Once it is on, paid appointments earn stamps or points.',
    ruleStamps: 'Stamp card: {count} per paid appointment',
    offYes: 'Yes, turn off',
    stampsHint: 'A paid appointment = a stamp. After a reward the card starts again.',
    stampsPerVisit: 'Stamps per appointment',
    minSpend: 'Minimum appointment amount ({currency}), 0 — any',
    maxDiscount: 'Maximum discount per appointment (%)',
    stacking: 'Discounts can be combined on one appointment',
    noStacking: 'One discount per appointment',
    minSpendRule: 'from {amount} per appointment',
    rulesProblem: {
      stampsPerVisit: 'Stamps per appointment: a number from 0 to 100.',
    },
    tiers: 'Client tiers',
    tiersHint:
      'E.g. Standard, Silver, Gold, VIP — you choose the names and thresholds. A tier is counted from paid appointments or the amount paid over the last days; each tier can have its own discount.',
    tierBasisVisits: 'From the number of appointments',
    tierThresholdVisits: 'From how many appointments (tier {n})',
    tierFromVisits: 'min. appointments: {count}',
    tiersProblem: {
      threshold: 'Tier {n}: enter the threshold — appointments or an amount.',
    },
    bonusRules: 'Extra rewards',
    bonusRulesHint:
      'E.g. ×2 on Monday–Wednesday at one specialist, to fill quiet days. Rules do not add up: a paid appointment gets the best one.',
    bonusWithin: 'When back within days, empty — any appointment (rule {n})',
    remove: 'Remove from the catalog',
    removeAsk:
      'Remove this reward from the catalog? Coupons clients have already taken stay valid.',
    onlyServices: 'Coupon only for services (nothing checked = any)',
    rewardConflict: 'Someone has just changed this reward — showing the current catalog.',
    types: {
      earn: 'Earned for an appointment',
      redeem: 'Rewards payment',
    },
  },
  settings: {
    changed: {
      accounting: 'You changed how the day is closed out.',
    },
    rules: {
      deadline: 'Moving and canceling',
      leadExample: 'Appointment at 3:00 PM — book until {time}',
      leadZero: 'Book until the appointment starts',
      deadlineExample:
        'Appointment at 3:00 PM — the client changes it until {time}, then calls the salon',
      deadlineZero: 'The client changes it until the appointment starts',
      beforeVisit: '{n} before the appointment',
      visitZero: 'Until the appointment starts',
    },
    questions: {
      hint: 'The client answers if they wish. The specialist sees the answers in the appointment.',
      mood: 'Mood of the appointment',
    },
    legal: {
      hintOwn: 'Online booking cannot be turned on without these texts.',
      termsHint: 'Booking, moving, canceling, being late',
      needCompany: 'To turn on online booking, fill in the company details.',
      keepCountry:
        'Clients book online. Before changing the country, write your own booking terms and privacy policy or turn online booking off.',
      needTexts: 'To turn on online booking, write both texts.',
      contact: 'Also add the salon phone or email in “Salon details”.',
    },
  },
  guard: {
    hint: 'Clients who often cancel, move or miss appointments can only book on your terms. The appointment history at this salon from the last year counts.',
    ruleLate: 'A cancellation later than {min} min before the appointment',
    ruleNoShows: 'Missed appointments: {n}',
    actions: {
      prepay: 'Pay for the missed appointments in the salon first',
    },
    offYes: 'Yes, turn off',
    lateMinutes: 'Less than how many minutes before the appointment',
    release: 'Unblock',
    releaseOne: 'Unblock: {name}',
    releaseAsk: 'Unblock? Counting starts again; the history stays.',
  },
  reviews: {
    hint: 'What clients wrote after their appointments. A specialist sees reviews of their own appointments.',
    settingsHint:
      'The client rates the specialist (1–5 stars) and may add a few words — only after an appointment that took place. Reviews are shown on the booking page without clients’ names. We ask by email clients who agreed to messages.',
    hoursLabel: 'Ask {n} h after the appointment ends',
  },
  history: {
    hint: 'Who changed services, the team, schedules, permissions, clients, the loyalty program and settings, and when. Changes to appointments are in each appointment’s history.',
    actions: {
      'visits.exported': 'Appointments file downloaded',
      'counter_sale.created': 'Sale without an appointment',
      'counter_sale.cancelled': 'Sale without an appointment canceled',
      'loyalty.program.updated': 'Loyalty program changed',
      'loyalty.coupon.cancelled': 'Coupon canceled',
      'loyalty.bonus_rules.replaced': 'Rules for earning rewards changed',
      'waitlist.removed': 'Client removed from the waitlist',
    },
  },
  messages: {
    birthdayExample: 'Happy birthday! Enjoy {percent}% off an appointment. Valid for {days}.',
    birthdayExampleEarly:
      'Your birthday is coming up! Enjoy {percent}% off an appointment. Valid for {days} from the birthday — through {date}.',
    dayQuestion: 'How many days before the appointment?',
    waitlist: 'Waitlist',
    before: 'Before the appointment',
    reminderDaysBefore: 'Days before the appointment (0–30)',
    winbackDays: 'Days since the last appointment (1–365)',
    holdOff: 'Do not hold — email everyone the available times',
    rebook: 'Time for the next appointment',
    rebookOn: 'Send clients a “Time for your next appointment?” reminder',
    rebookDays: 'Days after the last appointment (7–365)',
    rebookHint:
      'One email after each appointment, from the salon, with a link to book the same specialist. Only to clients who agreed to the salon’s messages and have nothing booked ahead. Every email has an unsubscribe link.',
  },
  bookingLink: {
    labels: {
      cancelled: 'Sharing canceled.',
    },
    embedHint:
      'Paste this code into your website before </body>. A "Book an appointment" button appears in the corner and booking opens in a window — the client stays on your site.',
    qrScan: 'Scan to book an appointment',
    staffQrHint:
      'For the mirror or business card: after scanning, the client books with this very person, and “Where they came from” shows the appointments from each code.',
    offline:
      'Online booking is off — clients will see the salon page but cannot book. Turn it on in the salon settings.',
  },
  shop: {
    hint: 'Products clients see on the salon page and pick up at an appointment. Prices and stock are changed in “Shop”. Pictures of the cards are added in the web dashboard.',
    pieces: '{n} units',
    marketNeedsCard:
      'To sell in the Shop, pick the product’s card from the catalog — the same card for every salon selling it.',
    card: 'Catalog card',
    noCard: 'No catalog card.',
    pick: 'Pick from the catalog',
    pickClose: 'Close the catalog',
    addInvalid:
      'Enter a name, a price (e.g. 45 or 45.50) and the units in stock (or leave it empty).',
    stock: 'Units in stock (empty = not counted)',
    eanTaken: 'A card with this EAN is already in the catalog — pick it from the list.',
    base: {
      configure: 'Choose the catalog, price group and warehouse in the web panel: Integrations.',
      neverSynced: 'Not synced yet.',
      syncedAt: 'Last synced: {when}.',
      failedAt: 'The last sync ({when}) failed: {why}',
      syncNow: 'Sync now',
      errors: {
        tooSoon: 'It was synced a moment ago — try again in a minute.',
      },
    },
  },
  vouchers: {
    checkSale:
      'Sale unconfirmed. Check the amount and recipient in the gift card list before selling again.',
    open: 'Gift cards',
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
    newTitle: '+ Sell a gift card',
    amount: 'Gift card amount',
    sell: 'Sell gift card',
    sold: 'Gift card sold. Code to write on the gift card: {code}',
    listTitle: 'Gift cards sold',
    empty: 'No gift cards sold yet.',
    activeTotal: 'Left on valid gift cards: {amount}',
    csv: 'Download gift cards CSV',
    usesCsv: 'Download gift card payments CSV',
    share: 'Send gift card',
    shareTitle: 'Gift card — {salon}',
    shareCopied: 'Gift card copied — paste it into a message.',
    shareFailed: 'Could not send the gift card.',
    paymentLabel: 'How the client paid for the gift card',
    paymentHint:
      'A gift card sold for cash is added to that day\'s register ("Close out the register"). Optional.',
    cancel: 'Cancel gift card',
    cancelAsk: 'Cancel gift card {code}? It can no longer be used to pay.',
    cancelled: 'Gift card {code} canceled.',
    undoAsk: 'Undo the payment of {amount}? The amount goes back to the gift card.',
    undone: 'Payment of {amount} undone — {left} left on the gift card.',
    visitOpen: 'Paying with a gift card?',
    visitPaid: 'Paid with a gift card: {amount}',
    visitLeft: 'Still due for the appointment: {amount}',
    visitCovered: 'The gift card covered the whole appointment.',
    errorBalance: 'Less is left on the gift card — enter an amount no bigger than what is left.',
    errorExpired: 'This gift card is no longer valid.',
    errorCancelled: 'This gift card was canceled.',
    errorVisitNotPayable:
      'A gift card can pay only a booked or completed appointment — not a canceled or missed one.',
    edit: 'Change gift card',
    edited: 'Gift card {code} changes saved.',
  },
};
