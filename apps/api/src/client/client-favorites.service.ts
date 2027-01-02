import { bookable, bookingStops, channelOpen } from '../common/platform-access';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException, notFound } from '../common/app-exception';
import { PrismaService } from '../prisma/prisma.service';
import { todayHoursOf } from '../scheduling/today-hours';
import type { ClientFavoritesResponse } from './client-favorites.responses';
import type { ClientAuth } from './client.service';

/** A client keeps at most this many favourite salons. */
export const MAX_FAVORITES = 100;

/**
 * "Favourite salons" of a signed-in client. Rows belong to the person only: salons never see
 * who saved them, and a client never sees anyone else's list.
 */
@Injectable()
export class ClientFavoritesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(client: ClientAuth): Promise<ClientFavoritesResponse> {
    const rows = await this.prisma.clientFavorite.findMany({
      where: { personId: client.personId },
      select: {
        createdAt: true,
        location: {
          select: {
            id: true,
            timezone: true,
            staffMembers: {
              // Those who take online bookings: their hours are the salon's (task 362).
              where: { active: true, services: { some: { service: { active: true } } } },
              select: {
                id: true,
                workingHours: { select: { weekday: true, startMinute: true, endMinute: true } },
              },
            },
            slug: true,
            name: true,
            addressLine: true,
            city: true,
            postalCode: true,
            state: true,
            onlineBookingEnabled: true,
            platformAccess: bookingStops,
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { locationId: 'asc' }],
    });
    // Task 367: "Otwarte teraz" on the cards — only for salons a client can book.
    const today = await todayHoursOf(
      this.prisma,
      rows
        .filter((row) => bookable(row.location))
        .map(({ location: l }) => ({ id: l.id, timezone: l.timezone, staff: l.staffMembers })),
    );
    return {
      items: rows.map(({ createdAt, location }) => {
        const {
          id,
          staffMembers: _staff,
          onlineBookingEnabled: _enabled,
          platformAccess: _access,
          ...salon
        } = location;
        const open = bookable(location);
        return {
          ...salon,
          bookable: open,
          addedAt: createdAt.toISOString(),
          todayHours: open ? (today.get(id)?.intervals ?? []) : [],
        };
      }),
    };
  }

  /** Saving a salon twice keeps the first date. Only salons open for online booking. */
  async add(client: ClientAuth, slug: string): Promise<void> {
    const location = await this.prisma.location.findFirst({
      where: { slug: slug.toLowerCase(), onlineBookingEnabled: true, ...channelOpen('booking') },
      select: { id: true },
    });
    if (!location) throw notFound('Location');
    const key = { personId: client.personId, locationId: location.id };
    await this.prisma.$transaction(async (tx) => {
      // Serialize additions for this client, including two salons competing for the last slot.
      await tx.$queryRaw`SELECT id FROM person WHERE id = ${client.personId}::uuid FOR UPDATE`;
      const existing = await tx.clientFavorite.findUnique({
        where: { personId_locationId: key },
        select: { createdAt: true },
      });
      if (existing) return;
      const count = await tx.clientFavorite.count({
        where: { personId: client.personId },
      });
      if (count >= MAX_FAVORITES) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'TOO_MANY_FAVORITES',
          `At most ${MAX_FAVORITES} favourite salons`,
        );
      }
      await tx.clientFavorite.create({ data: key });
    });
  }

  /** Removing a salon that is not on the list (or no longer exists) is not an error. */
  async remove(client: ClientAuth, slug: string): Promise<void> {
    await this.prisma.clientFavorite.deleteMany({
      where: { personId: client.personId, location: { slug: slug.toLowerCase() } },
    });
  }
}
