import type { Prisma } from '../generated/prisma/client';

/**
 * Task 609: whether a visit counts as one that took place — for reviews, the "How was it?" email
 * and "Time for your next visit". A finished visit still "confirmed" counts, except one the salon
 * never approved (cancellation guard, `approvalRequestedAt` set): the client did not come, the
 * salon only never answered. Cancelled, no-show and expired visits never count.
 */
export function visitTookPlace(
  visit: { status: string; endAt: Date; approvalRequestedAt: Date | null },
  now: Date,
): boolean {
  if (visit.status === 'completed') return true;
  return (
    visit.status === 'confirmed' &&
    visit.approvalRequestedAt === null &&
    visit.endAt.getTime() <= now.getTime()
  );
}

/** Prisma filter for the visits `visitTookPlace` can accept (the time is checked separately). */
export const TOOK_PLACE_WHERE: Prisma.AppointmentWhereInput = {
  OR: [{ status: 'completed' }, { status: 'confirmed', approvalRequestedAt: null }],
};

/** A later no-show does not erase an existing public review. It still blocks writing one. */
export const PUBLIC_REVIEW_WHERE: Prisma.VisitReviewWhereInput = {
  appointment: { status: { in: ['confirmed', 'completed', 'no_show'] } },
  // «Napisz tylko do salonu» (owner, 28.11.2026): private reviews are never public.
  private: false,
  // N97: hidden by the platform after a complaint.
  hiddenAt: null,
};

/**
 * «Prywatna wiadomość»: only owners and managers see private reviews (and count them in the
 * cabinet's stars); staff — Specjalista, Specjalista Pro, Recepcja — never do.
 */
export function seesPrivateReviews(m: { role: string }): boolean {
  return m.role === 'owner' || m.role === 'manager';
}
