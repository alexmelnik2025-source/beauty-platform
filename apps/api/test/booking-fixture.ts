import type { AppointmentStatus } from '../src/generated/prisma/client';
import type { TestContext } from './helpers';
import type { MadeSalon } from './search-fixture';

/** A visit written straight to the database. `service` and `staff` are the names of the fixture. */
export async function makeVisit(
  ctx: TestContext,
  salon: MadeSalon,
  visit: {
    service: string;
    staff: string;
    start: number;
    minutes?: number;
    status?: AppointmentStatus;
    email?: string;
    source?: 'online' | 'manual';
    channel?: string;
    createdAt?: Date;
  },
) {
  const startAt = new Date(visit.start);
  const endAt = new Date(visit.start + (visit.minutes ?? 30) * 60_000);
  const customer = visit.email
    ? await ctx.prisma.customer.upsert({
        where: { organizationId_email: { organizationId: salon.orgId, email: visit.email } },
        create: {
          organizationId: salon.orgId,
          name: 'Anna',
          phone: '+48600100200',
          email: visit.email,
        },
        update: {},
      })
    : null;
  return ctx.prisma.appointment.create({
    data: {
      locationId: salon.locationId,
      staffId: salon.staff[visit.staff]!,
      serviceId: salon.services[visit.service]!,
      customerId: customer?.id,
      status: visit.status ?? 'confirmed',
      source: visit.source ?? 'online',
      channel: visit.channel,
      startAt,
      endAt,
      blockedUntil: endAt,
      priceGrosze: 100,
      durationMinutes: visit.minutes ?? 30,
      bufferMinutes: 0,
      ...(visit.createdAt ? { createdAt: visit.createdAt } : {}),
    },
  });
}
