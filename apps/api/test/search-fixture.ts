import { randomUUID } from 'node:crypto';
import type { Language, Skill, Specialty } from '../src/generated/prisma/client';
import { LEGAL_TEXTS, type TestContext } from './helpers';

export const WARSAW = { latitude: 52.2297, longitude: 21.0122 };
/** A place about `km` north of `from`. */
export const north = (km: number, from = WARSAW) => ({
  latitude: from.latitude + km / 111.195,
  longitude: from.longitude,
});

export interface SpecialistFixture {
  name: string;
  /** Service name → this specialist's own price (grosze), or null for the service's. */
  does: Record<string, number | null>;
  languages?: Language[];
  specialties?: Specialty[];
  skills?: Skill[];
  /** Every day, minutes after midnight; none = never works. */
  hours?: [number, number] | null;
  active?: boolean;
}

export interface SalonFixture {
  name: string;
  city?: string;
  addressLine?: string;
  at?: { latitude: number; longitude: number };
  timezone?: string;
  currency?: string;
  country?: string;
  online?: boolean;
  /** Service name → price in grosze and minutes. */
  services: Record<string, { price: number; minutes?: number; category?: string }>;
  staff: SpecialistFixture[];
}

/** A salon written straight to the database: the search reads what the cabinet would have saved. */
export async function makeSalon(ctx: TestContext, salon: SalonFixture) {
  const db = ctx.prisma;
  const org = await db.organization.create({ data: { name: salon.name } });
  const location = await db.location.create({
    data: {
      organizationId: org.id,
      name: salon.name,
      slug: `s-${randomUUID()}`,
      country: salon.country ?? 'PL',
      currency: salon.currency ?? 'PLN',
      timezone: salon.timezone ?? 'Europe/Warsaw',
      addressLine: salon.addressLine ?? 'ul. Prosta 1',
      city: salon.city ?? 'Warszawa',
      postalCode: '00-001',
      ...(salon.at ?? WARSAW),
      onlineBookingEnabled: salon.online ?? true,
      minLeadMinutes: 0,
      ...LEGAL_TEXTS,
    },
  });
  const services: Record<string, string> = {};
  for (const [name, { price, minutes, category }] of Object.entries(salon.services)) {
    const group = category
      ? await db.serviceCategory.upsert({
          where: { locationId_name: { locationId: location.id, name: category } },
          create: { locationId: location.id, name: category },
          update: {},
        })
      : null;
    const row = await db.service.create({
      data: {
        locationId: location.id,
        name,
        priceGrosze: price,
        durationMinutes: minutes ?? 30,
        categoryId: group?.id,
      },
    });
    services[name] = row.id;
  }
  const staff: Record<string, string> = {};
  for (const [sortOrder, s] of salon.staff.entries()) {
    const hours = s.hours === undefined ? ([0, 1440] as const) : s.hours;
    const row = await db.staffMember.create({
      data: {
        locationId: location.id,
        displayName: s.name,
        languages: s.languages ?? ['pl'],
        specialties: s.specialties ?? [],
        skills: s.skills ?? [],
        active: s.active ?? true,
        sortOrder,
        services: {
          create: Object.entries(s.does).map(([name, priceGrosze]) => ({
            serviceId: services[name]!,
            priceGrosze,
          })),
        },
        workingHours: {
          create: hours
            ? [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
                weekday,
                startMinute: hours[0],
                endMinute: hours[1],
              }))
            : [],
        },
      },
    });
    staff[s.name] = row.id;
  }
  return { orgId: org.id, locationId: location.id, slug: location.slug, services, staff };
}
export type MadeSalon = Awaited<ReturnType<typeof makeSalon>>;
