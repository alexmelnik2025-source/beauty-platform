import { createHmac, timingSafeEqual } from 'node:crypto';
import { channelOpen } from '../common/platform-access';
import type { InvibConsent, PhotoCopyKind, Prisma } from '../generated/prisma/client';

/** N23: a work may be shown: its client agrees, still has the account, and the salon let it. */
export const SHOWN_WORK = {
  consent: 'given',
  approvedAt: { not: null },
  personId: { not: null },
} satisfies Prisma.InvibWorkWhereInput;

/**
 * Photos anybody may see. Every public page reads photos through this: a photo from a visit is
 * nowhere to be found without the client's consent, and one the platform has hidden or stopped,
 * nowhere.
 */
export const PUBLIC_PHOTO = {
  staged: false,
  hiddenAt: null,
  OR: [{ invib: null }, { invib: SHOWN_WORK }],
  // N95: the platform has stopped the works of this salon; its other photos stay.
  AND: [{ OR: [{ artistId: null }, { location: channelOpen('invib') }] }],
} satisfies Prisma.PhotoWhereInput;

export const WORK_STATES = [
  'draft',
  'asked',
  'refused',
  'withdrawn',
  'review',
  'shown',
  'hidden',
] as const;
export type WorkState = (typeof WORK_STATES)[number];

export function workState(
  work: { consent: InvibConsent; approvedAt: Date | null; personId: string | null },
  photo: { hiddenAt: Date | null } | null,
): WorkState {
  if (photo?.hiddenAt) return 'hidden';
  if (work.consent !== 'given') return work.consent;
  // The account of the client is gone, and the consent with it.
  if (!work.personId) return 'withdrawn';
  return work.approvedAt ? 'shown' : 'review';
}

/** A link to a photo that is not public works this long. */
const LINK_SECONDS = 60 * 60;
const signature = (secret: string, photoId: string, exp: number) =>
  createHmac('sha256', secret).update(`private-photo:${photoId}:${exp}`).digest('hex');

/** The address of a photo or of its copy; signed when `secret` is given, for those who may see it. */
export function photoLink(photoId: string, copy?: PhotoCopyKind, secret?: string): string {
  const query = new URLSearchParams(copy && { copy });
  if (secret) {
    const exp = Math.floor(Date.now() / 1000) + LINK_SECONDS;
    query.set('exp', String(exp));
    query.set('sig', signature(secret, photoId, exp));
  }
  return `/v1/public/photos/${photoId}${query.size ? `?${query}` : ''}`;
}

export function isSigned(secret: string, photoId: string, exp: unknown, sig: unknown): boolean {
  const until = Number(exp);
  if (!Number.isInteger(until) || until * 1000 <= Date.now()) return false;
  const expected = Buffer.from(signature(secret, photoId, until));
  const given = Buffer.from(String(sig));
  return expected.length === given.length && timingSafeEqual(expected, given);
}
