import { bookable as isBookable, bookingStops, channelOpen } from '../common/platform-access';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException, notFound } from '../common/app-exception';
import { PrismaService } from '../prisma/prisma.service';
import { photoUrl } from '../scheduling/photos.service';
import { addDays, localToday } from '../scheduling/time';
import { OffersService } from '../search/offers.service';
import { PeopleService, type Candidate } from '../search/people.service';
import type { ClientAuth } from './client.service';
import type { FavoriteSpecialistsResponse } from './favorite-specialists.responses';

/** A client keeps at most this many favourite specialists. */
export const MAX_FAVORITE_SPECIALISTS = 100;

/** Who takes online bookings: in an open salon, working there, with a service to book. */
const BOOKABLE = {
  active: true,
  location: { onlineBookingEnabled: true, ...channelOpen('booking') },
  services: { some: { service: { active: true } } },
};

/**
 * Favourite specialists of a signed-in client (owner 02.01.2027), before any visit too. As with
 * the favourite salons, nobody in the salon sees who saved whom, and saving sends nothing.
 */
@Injectable()
export class FavoriteSpecialistsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly people: PeopleService,
    private readonly offers: OffersService,
  ) {}

  async list(client: ClientAuth, now = Date.now()): Promise<FavoriteSpecialistsResponse> {
    const rows = await this.prisma.clientFavoriteStaff.findMany({
      where: { personId: client.personId },
      select: {
        createdAt: true,
        staff: {
          select: {
            id: true,
            active: true,
            displayName: true,
            specialties: true,
            customSpecialty: true,
            skills: true,
            photo: { select: { id: true } },
            services: {
              where: { service: { active: true } },
              select: {
                priceGrosze: true,
                durationMinutes: true,
                service: {
                  select: {
                    id: true,
                    name: true,
                    priceGrosze: true,
                    durationMinutes: true,
                    bufferMinutes: true,
                    sortOrder: true,
                  },
                },
              },
            },
            location: {
              select: {
                id: true,
                slug: true,
                name: true,
                addressLine: true,
                city: true,
                timezone: true,
                slotStepMinutes: true,
                minLeadMinutes: true,
                bookingHorizonDays: true,
                onlineBookingEnabled: true,
                platformAccess: bookingStops,
              },
            },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { staffId: 'asc' }],
    });
    const bookable = rows.flatMap(({ staff }): Candidate[] => {
      const [shortest] = staff.services
        .map(({ service, ...own }) => ({
          id: service.id,
          name: service.name,
          price: own.priceGrosze ?? service.priceGrosze,
          minutes: own.durationMinutes ?? service.durationMinutes,
          buffer: service.bufferMinutes,
          order: service.sortOrder,
        }))
        .sort((a, b) => a.minutes - b.minutes || a.order - b.order || (a.id < b.id ? -1 : 1));
      if (!staff.active || !isBookable(staff.location) || !shortest) return [];
      return [
        {
          staffId: staff.id,
          location: staff.location,
          km: null,
          byService: false,
          byPerson: true,
          average: null,
          reviews: 0,
          services: [shortest],
          inSalon: 1,
          total: 1,
          listed: 1,
        },
      ];
    });
    const [timed, stars] = await Promise.all([
      this.people.withTimes(bookable, {}, now),
      this.offers.stars(bookable.map((p) => p.staffId)),
    ]);
    const people = new Map(timed.map((p) => [p.staffId, p]));
    return {
      items: rows.map(({ createdAt, staff }) => {
        const { slug, name, addressLine, city, timezone, bookingHorizonDays } = staff.location;
        const person = people.get(staff.id);
        const time = person?.times[0];
        const rating = stars.get(staff.id);
        return {
          staffId: staff.id,
          name: staff.displayName,
          // Of somebody who left only the name stays, as the client saved it.
          photoUrl: person && staff.photo ? photoUrl(staff.photo.id) : null,
          specialties: person ? staff.specialties : [],
          customSpecialty: person ? staff.customSpecialty : null,
          skills: person ? staff.skills : [],
          rating: rating?.average ?? null,
          reviewCount: rating?.count ?? 0,
          salon: { slug, name, addressLine, city, timezone },
          bookable: !!person,
          serviceId: person?.service.id ?? null,
          nearestTime: time ? { start: time.start, date: time.date, time: time.time } : null,
          noTimesUntil:
            person && !time ? addDays(localToday(now, timezone), bookingHorizonDays) : null,
          addedAt: createdAt.toISOString(),
        };
      }),
    };
  }

  /** Saving twice keeps the first date. */
  async add(client: ClientAuth, staffId: string): Promise<void> {
    const staff = await this.prisma.staffMember.findFirst({
      where: { id: staffId, ...BOOKABLE },
      select: { id: true },
    });
    if (!staff) throw notFound('Specialist');
    const key = { personId: client.personId, staffId };
    await this.prisma.$transaction(async (tx) => {
      // One addition of a client at a time: two must not take the last place.
      await tx.$queryRaw`SELECT id FROM person WHERE id = ${client.personId}::uuid FOR UPDATE`;
      if (await tx.clientFavoriteStaff.findUnique({ where: { personId_staffId: key } })) return;
      const count = await tx.clientFavoriteStaff.count({ where: { personId: client.personId } });
      if (count >= MAX_FAVORITE_SPECIALISTS) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'TOO_MANY_FAVORITES',
          `At most ${MAX_FAVORITE_SPECIALISTS} favourite specialists`,
        );
      }
      await tx.clientFavoriteStaff.create({ data: key });
    });
  }

  async remove(client: ClientAuth, staffId: string): Promise<void> {
    await this.prisma.clientFavoriteStaff.deleteMany({
      where: { personId: client.personId, staffId },
    });
  }
}
