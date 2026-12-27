import type { Prisma } from '../generated/prisma/client';

/**
 * AU-C2: a visit is closed when it is paid («Opłacono»), marked «Nie przyszedł» or cancelled.
 * Open: a client's visit that has started and is none of these. The 22:00 reminder and the
 * list «Zamknij wizyty» of the salon app both use this one definition.
 */
export function openVisitWhere(now: Date) {
  return {
    customerId: { not: null },
    startAt: { lte: now },
    OR: [{ status: 'confirmed' }, { status: 'completed', paidAt: null }],
  } satisfies Prisma.AppointmentWhereInput;
}
