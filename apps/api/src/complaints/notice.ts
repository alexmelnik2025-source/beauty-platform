import { createHmac, timingSafeEqual } from 'node:crypto';
import { LOCALE_TAGS } from '../booking/booking-templates';
import { salonTag } from '../common/usa';
import type { Locale, ReportReason } from '../generated/prisma/client';
import { noticeWords } from './notice-words';

const signature = (secret: string, id: string) =>
  createHmac('sha256', secret).update(`content-case:${id}`).digest('hex').slice(0, 32);

/** The link of whoever may answer, without signing in: a review may come from a guest. */
export const caseToken = (secret: string, id: string) => `${id}.${signature(secret, id)}`;

/** The case the link is for; null when nobody here made the link. */
export function caseOfToken(secret: string, token: string): string | null {
  const [id = '', given = ''] = token.split('.');
  const expected = Buffer.from(signature(secret, id));
  const sent = Buffer.from(given);
  return expected.length === sent.length && timingSafeEqual(expected, sent) ? id : null;
}

/** The letter about a hidden photo or review: why, and until when to answer. */
export function renderNotice(
  locale: Locale,
  about: {
    kind: 'photo' | 'review';
    salonName: string;
    timezone: string;
    reason: ReportReason;
    note: string | null;
    until: Date;
    link: string;
  },
) {
  const w = noticeWords[locale];
  const subject = about.kind === 'photo' ? w.hiddenPhoto : w.hiddenReview;
  const date = new Intl.DateTimeFormat(salonTag(LOCALE_TAGS[locale], about.timezone), {
    dateStyle: 'long',
    timeZone: about.timezone,
  }).format(about.until);
  return {
    subject: `${subject}: ${about.salonName}`,
    text: [
      `${subject}: ${about.salonName}`,
      [`${w.reason}: ${w.reasons[about.reason]}`, about.note].filter(Boolean).join('\n'),
      `${w.until.replace('{date}', date)}\n${about.link}`,
    ].join('\n\n'),
    lang: locale,
  };
}
