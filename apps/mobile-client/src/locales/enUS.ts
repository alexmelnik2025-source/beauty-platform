import type { WordChanges } from '../us';
import type { Dictionary } from './pl';

/**
 * American English (owner 01.01.2027): only the entries an American reads differently from
 * ./en, which stays as it is for everyone else. Not a language of its own. A renamed key does not
 * compile. Left out on purpose: tax, company numbers, legal texts and payment methods.
 */
export const EN_US: WordChanges<Dictionary> = {
  visits: {
    downloadDataHint:
      'A file with the data the salons keep about you: client card, consents, visits and bonuses.',
    status: {
      cancelled: 'Canceled',
    },
  },
  visit: {
    cancelled: 'The visit is canceled.',
  },
  book: {
    termsNeeded: 'Check the box to accept the booking rules.',
    badPhone: 'Enter a phone number, e.g. +1 212-555-0123.',
  },
  shipping: {
    cancelled: 'Canceled',
    tracking: 'Track package',
  },
  shop: {
    reserved: 'Set aside for your visit on {when}. You pay at the salon. Change it in “My visits”.',
  },
  voucherCheck: {
    open: 'Gift card balance',
    title: 'Gift card',
    code: 'Gift card code',
    notFound: 'This salon has no gift card with this code. Check the letters and digits.',
    statusCancelled: 'Canceled',
  },
  salon: {
    voucherTitle: 'I have a gift card',
  },
  favorites: {
    tab: 'Favorites',
    empty: 'No favorite salons yet.',
    add: '♡ Add to favorites',
    saved: '♥ In favorites',
    remove: 'Remove from favorites',
    tooMany: 'You already have 100 favorite salons. Remove one to add another.',
  },
  waitlist: {
    title: 'Waitlist',
    signInFirst:
      "To join the waitlist in the app, sign in to “My visits” (or join on the salon's booking page).",
    joined: "You are on the waitlist: {day}. We'll email you when a time frees up.",
    tooMany:
      'You can join the waitlist for up to 3 dates at this salon. To choose another date, remove one in “My visits”.',
    leaveAsk: 'Leave the waitlist?',
  },
  visitProducts: {
    saveForNext: 'Set aside for my next visit',
    savedForNext: 'Set aside for your visit {when}',
  },
  error: {
    notFound: 'This salon is no longer in the catalog.',
  },
  specialty: {
    hairdresser: 'Hair stylist',
  },
};
