import { ApiError, type ClientApi, type ClientWaitlistEntry, type Locale } from './api';
import { formatDay, formatInstant, parseInstant } from './format';
import { fill } from './i18n';
import { dialForTimeZone, normalizePhone } from './phone';
import { waitlistOfferWords } from './screens/waitlistOfferWords';

type Offer = NonNullable<ClientWaitlistEntry['offer']>;
export function windowLabel(
  entry: Pick<ClientWaitlistEntry, 'windowFrom' | 'windowTo'>,
  locale: Locale,
) {
  return entry.windowFrom && entry.windowTo
    ? `${entry.windowFrom}–${entry.windowTo}`
    : waitlistOfferWords[locale].wholeDay;
}
export function offerTitle(offer: Offer, zone: string, locale: Locale) {
  return fill(waitlistOfferWords[locale].offerCard, {
    day: formatDay(offer.date, locale),
    time: offer.time,
    until: formatInstant(offer.expiresAt, locale, {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }),
  });
}
export function minutesLeft(expiresAt: string, now = Date.now()) {
  const ms = parseInstant(expiresAt) - now;
  return Number.isFinite(ms) ? Math.max(0, Math.ceil(ms / 60000)) : 0;
}
export async function answerOffer(
  api: ClientApi,
  entry: ClientWaitlistEntry,
  action: 'confirm' | 'decline',
  phone: string,
) {
  const number =
    action === 'confirm' && entry.offer?.needsPhone
      ? normalizePhone(phone, dialForTimeZone(entry.salon.timezone))
      : undefined;
  if (number !== undefined && !/^\+[1-9]\d{6,14}$/.test(number)) return 'badPhone';
  try {
    await api.respondToOffer(entry.id, action, number);
    return action;
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 410 && error.code === 'OFFER_GONE') return 'offerGone';
      if (
        number !== undefined &&
        (error.code === 'PHONE_REQUIRED' || error.code === 'VALIDATION_ERROR')
      )
        return 'badPhone';
    }
    throw error;
  }
}
