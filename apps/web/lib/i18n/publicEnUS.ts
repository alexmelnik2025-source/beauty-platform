import { american, type WordChanges } from './publicUS';
import { en } from './en';
import type { Dict } from './pl';

export { en };

/**
 * American English (owner 01.01.2027): only the entries an American reads differently from
 * ./en, which stays as it is for everyone else. Not a language of its own. A renamed key does not
 * compile. Left out on purpose: tax, company numbers, legal texts and payment methods.
 */
export const EN_US: WordChanges<Dict> = {
  delivery: {
    cancelled: 'Canceled',
    tracking: 'Track package',
  },
  errors: {
    VOUCHER_BALANCE: 'Less is left on the gift card — enter an amount no bigger than what is left.',
    VOUCHER_EXPIRED: 'This gift card is no longer valid.',
    VOUCHER_CANCELLED: 'This gift card was canceled.',
    COUPON_NOT_ACTIVE: 'This coupon is already used, canceled or no longer valid.',
  },
  waitlist: {
    title: 'Waitlist',
    cancelled: 'You are no longer on the waitlist.',
    booked: 'The time from the waitlist is booked.',
  },
  booking: {
    waitlistDone: 'You are on the waitlist. We will email you when a time becomes free.',
    rememberMeHint:
      'Next time your details fill in by themselves, and your visits are in the “My visits” app. Do not check this on someone else’s device.',
  },
  manage: {
    cancelled: 'Appointment canceled.',
  },
  visits: {
    downloadDataHint:
      'A file with the data the salons keep about you: client card, consents, visits and bonuses.',
    allFavorites: 'All favorites',
  },
  visitProducts: {
    pickupHanded: 'Product picked up',
    saveForNext: 'Set aside for my next visit',
    savedForNext: 'Set aside for your visit {when}',
    bringing: 'We will set aside for this visit: {items}',
    moveLead:
      'We will move the products set aside to your new visit. You pay when you pick them up.',
  },
  voucherCheck: {
    open: 'Have a gift card? Check what is left',
    title: 'Check a gift card',
    hint: 'Type the code from the gift card to see what is left on it and how long it is valid.',
    code: 'Gift card code',
    notFound: 'This salon has no gift card with this code. Check the letters and digits.',
    statusCancelled: 'Canceled',
    payAtSalon: 'You pay with the gift card at the salon, at your visit.',
  },
  favorites: {
    tab: 'Favorites',
    empty: 'No favorite salons yet. Open a salon in the catalog and click “♡ Add to favorites”.',
    add: '♡ Add to favorites',
    saved: '♥ In favorites',
    remove: 'Remove from favorites',
    tooMany: 'You already have 100 favorite salons. Remove one to add another.',
  },
  loyalty: {
    coupon_cancelled: 'canceled',
  },
  clientNav: {
    homeLead:
      'Barber, hair stylist, beautician — find a salon, pick a time and confirm with a code from your e-mail. No account needed.',
  },
  specialties: {
    names: {
      hairdresser: 'Hair stylist',
    },
  },
};

export const americanEn: Dict = american(en, EN_US);
