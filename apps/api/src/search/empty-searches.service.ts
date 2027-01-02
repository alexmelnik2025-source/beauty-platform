import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { safeError } from '../common/safe-error';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { searchTopic } from '../scheduling/search-words';
import { instantToLocal } from '../scheduling/time';
import type { Conditions } from './people.service';

export const KEPT_MONTHS = 24;
/** A smaller number could point at one person: it never leaves the server. */
export const FEWEST_SHOWN = 10;
/** A client further than this from every salon is counted without a city. */
const NEAR_KM = 30;
const DAY_MS = 24 * 3_600_000;
/** More waiting than this means that the database is in trouble: new ones are dropped. */
const MAX_WAITING = 1_000;

type Asked = Pick<
  Conditions,
  'q' | 'specialty' | 'skills' | 'near' | 'bounds' | 'staffId' | 'salon'
>;

/**
 * Owner 02.01.2027 (N99): searches that found nobody, as daily sums: day, city, service, number.
 * The words typed, the client, the address and the place are not stored: the words become one of
 * the services we know, and the place becomes the city of the nearest salon. The search never
 * waits for it and never fails because of it.
 */
@Injectable()
export class EmptySearchesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EmptySearchesService.name);
  private timer?: NodeJS.Timeout;
  private waiting = 0;
  private writing: Promise<void> = Promise.resolve();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (this.config.OUTBOX_POLL_MS > 0) {
      this.timer = setInterval(() => void this.tick(), DAY_MS / 4);
      this.timer.unref();
    }
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.settled();
  }

  /** Everything noted so far is written. */
  settled(): Promise<void> {
    return this.writing;
  }

  note(asked: Asked, now: number): void {
    // Inside one salon or for one specialist: says nothing about what a city lacks.
    if (asked.salon || asked.staffId || this.waiting >= MAX_WAITING) return;
    this.waiting += 1;
    this.writing = this.writing
      .then(() => this.write(asked, now))
      .catch((error) => this.logger.warn('An empty search was not counted', safeError(error)))
      .finally(() => (this.waiting -= 1));
  }

  private async write(asked: Asked, now: number): Promise<void> {
    const { city, timezone } = await this.cityOf(asked);
    const day = instantToLocal(now, timezone).date;
    await this.prisma.$executeRaw`
      INSERT INTO empty_search_day AS e (day, city, service, count)
      VALUES (${day}::date, ${city}, ${searchTopic(asked)}, 1)
      ON CONFLICT (day, city, service) DO UPDATE SET count = e.count + 1`;
  }

  /** '' = not known. */
  private async cityOf({ near, bounds }: Asked): Promise<{ city: string; timezone: string }> {
    const nowhere = { city: '', timezone: 'Europe/Warsaw' };
    const place =
      near ??
      (bounds && bounds.west <= bounds.east
        ? {
            latitude: (bounds.south + bounds.north) / 2,
            longitude: (bounds.west + bounds.east) / 2,
          }
        : null);
    if (!place) return nowhere;
    const up = NEAR_KM / 111.195;
    const km = Prisma.sql`(2 * 6371 * asin(least(1, sqrt(
      power(sin(radians(latitude - ${place.latitude}::float8) / 2), 2) +
      cos(radians(${place.latitude}::float8)) * cos(radians(latitude)) *
      power(sin(radians(longitude - ${place.longitude}::float8) / 2), 2)))))`;
    const [nearest] = await this.prisma.$queryRaw<{ city: string; timezone: string }[]>`
      SELECT left(initcap(btrim(split_part(city, ',', 1))), 80) AS city, timezone FROM location
      WHERE online_booking_enabled
        AND latitude BETWEEN ${place.latitude - up} AND ${place.latitude + up}
        AND ${km} <= ${NEAR_KM}
      ORDER BY ${km}, id LIMIT 1`;
    return nearest ?? nowhere;
  }

  /** What may be shown outside, for a future report: sums of the days, none under ten. */
  totals(from: string, to: string): Promise<{ city: string; service: string; count: number }[]> {
    return this.prisma.$queryRaw`
      SELECT city, service, sum(count)::int AS count FROM empty_search_day
      WHERE day BETWEEN ${from}::date AND ${to}::date
      GROUP BY city, service HAVING sum(count) >= ${FEWEST_SHOWN}
      ORDER BY sum(count) DESC, city, service`;
  }

  /** Forgets the days older than 24 months. */
  async forget(now = Date.now()): Promise<number> {
    return this.prisma.$executeRaw`
      DELETE FROM empty_search_day
      WHERE day < (${new Date(now)}::timestamptz AT TIME ZONE 'UTC')::date
        - make_interval(months => ${KEPT_MONTHS}::int)`;
  }

  private async tick(): Promise<void> {
    try {
      await this.forget();
    } catch (error) {
      this.logger.error('Old empty searches were not deleted', safeError(error));
    }
  }
}
