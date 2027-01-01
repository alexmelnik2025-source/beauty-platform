import { ApiError, type ClientApi, type ClientWaitlistEntry, type Locale } from './api';
import { isNetworkError } from './errors';
import { formatDay, formatInstant, parseInstant } from './format';
import { fill } from './i18n';
import { dialForTimeZone, normalizePhone } from './phone';
import { clockText } from './us';
import { waitlistOfferWords } from './screens/waitlistOfferWords';

import { withNetworkTimeout } from './withNetworkTimeout';

type Offer = NonNullable<ClientWaitlistEntry['offer']>;
export function windowLabel(
  entry: Pick<ClientWaitlistEntry, 'windowFrom' | 'windowTo'> & { salon?: { timezone: string } },
  locale: Locale,
) {
  const clock = (time: string) => clockText(time, locale, entry.salon?.timezone);
  return entry.windowFrom && entry.windowTo
    ? `${clock(entry.windowFrom)}–${clock(entry.windowTo)}`
    : waitlistOfferWords[locale].wholeDay;
}
export function offerTitle(offer: Offer, zone: string, locale: Locale) {
  return fill(waitlistOfferWords[locale].offerCard, {
    day: formatDay(offer.date, locale, zone),
    time: clockText(offer.time, locale, zone),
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
class InvalidOfferReply extends TypeError {}

export async function answerOffer(
  api: ClientApi,
  entry: ClientWaitlistEntry,
  action: 'confirm' | 'decline',
  phone: string,
  active: () => boolean = () => true,
) {
  const number =
    action === 'confirm' && entry.offer?.needsPhone
      ? normalizePhone(phone, dialForTimeZone(entry.salon.timezone))
      : undefined;
  if (number !== undefined && !/^\+[1-9]\d{6,14}$/.test(number)) return 'badPhone';
  try {
    const updated = await withNetworkTimeout(api.respondToOffer(entry.id, action, number));
    // An ambiguous confirmation needs the same reconciliation as a lost response.
    if (!updated?.id || updated.id !== entry.id)
      throw new InvalidOfferReply('Mismatched waitlist entry');
    // A stale decline cannot undo a booking already confirmed from the email link.
    if (updated.status === 'booked') return 'confirm';
    if (action === 'decline' && updated.status === 'waiting') return 'decline';
    // Preserve the status-less response that echoes the original offer.
    if (
      updated.status === undefined &&
      updated.offer &&
      updated.offer.date === entry.offer?.date &&
      updated.offer.time === entry.offer?.time &&
      updated.offer.expiresAt === entry.offer?.expiresAt
    )
      return action;
    throw new InvalidOfferReply('Invalid waitlist offer response');
  } catch (error) {
    const gone =
      error instanceof ApiError &&
      error.code === 'OFFER_GONE' &&
      (error.status === 410 || error.status === 409);
    const conflict = error instanceof ApiError && (gone || error.status === 409);
    const lost = !(error instanceof ApiError) && isNetworkError(error) && api.signedIn;
    const invalidReply = error instanceof InvalidOfferReply && api.signedIn;
    const reconcile = action === 'confirm' ? conflict || lost : invalidReply;
    if (reconcile && active()) {
      const list = await withNetworkTimeout(api.waitlist());
      const items = Array.isArray(list?.items) ? list.items : undefined;
      const current = items?.find((item) => item?.id === entry.id);
      if (current?.status === 'booked') return 'confirm';
      if (action === 'decline' && current?.status === 'waiting') return 'decline';
      // The active list omits booked entries. Disappearance alone is not proof.
      const offer = entry.offer;
      if (action === 'confirm' && items && !current && offer && active()) {
        const visits = await withNetworkTimeout(api.appointments('upcoming'));
        if (
          Array.isArray(visits?.items) &&
          visits.items.some(
            (visit) =>
              visit?.status === 'confirmed' &&
              visit.salon?.slug === entry.salon.slug &&
              // Incomplete entries can omit the service ID. Require a confirmed
              // visit with the same duration in that exact staff and salon slot.
              (entry.serviceId === undefined
                ? invalidReply &&
                  !!visit.id &&
                  !!entry.salon.slug &&
                  !!offer.staffName &&
                  !!visit.service?.id &&
                  offer.durationMinutes > 0 &&
                  visit.service.durationMinutes === offer.durationMinutes
                : visit.service?.id === entry.serviceId) &&
              visit.date === offer.date &&
              visit.time === offer.time &&
              visit.staff?.displayName === offer.staffName &&
              (!entry.staffId || visit.staff?.id === entry.staffId),
          )
        )
          return 'confirm';
      }
    }
    if (error instanceof ApiError) {
      if (gone) return 'offerGone';
      if (
        number !== undefined &&
        (error.code === 'PHONE_REQUIRED' || error.code === 'VALIDATION_ERROR')
      )
        return 'badPhone';
    }
    throw error;
  }
}
