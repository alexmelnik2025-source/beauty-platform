import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { recordDbQuery } from '../common/request-timing';

/** The part of Prisma's event API used here (the client type does not know the log option). */
interface QueryEvents {
  $on(event: 'query', listener: (event: { duration: number }) => void): void;
}

/**
 * Database access. Connects lazily on the first query, so the API can start
 * (and report the problem via /v1/health) even when the database is down.
 * Every query is counted towards the current request (request timing in development).
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnApplicationShutdown {
  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    super({
      // The adapter sends dates as UTC without an offset, and PostgreSQL reads them in the
      // session's time zone. On a server set to another zone every stored time would shift.
      adapter: new PrismaPg({
        connectionString: config.DATABASE_URL,
        options: '-c timezone=UTC',
      }),
      log: [{ emit: 'event', level: 'query' }],
    });
    (this as unknown as QueryEvents).$on('query', (event) => recordDbQuery(Number(event.duration)));
  }

  /**
   * Only after the server has answered the requests it was working on. Closing the connections
   * earlier fails a booking or payment halfway, and its repeat is refused for five minutes.
   */
  async onApplicationShutdown(): Promise<void> {
    await this.$disconnect();
  }
}
