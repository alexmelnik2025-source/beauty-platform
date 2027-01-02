import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ANONYMIZED_EMAIL, ANONYMIZED_NAME } from '../booking/customer-privacy.service';
import { archiveSearchAlerts, SEARCH_ALERT_BATCH } from '../client/search-alert-retention';
import { safeError } from '../common/safe-error';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, instantToLocal } from '../scheduling/time';

const BATCH_SIZE = 500;
const EVERY_MS = 30 * 60_000;

function nightlyCutoff(now: number, timezone: string): string | null {
  const { date, minute } = instantToLocal(now, timezone);
  return minute >= 3 * 60 && minute < 4 * 60 ? addDays(date, -90) : null;
}

/** Independent of the minute-by-minute offers, including on the first night with a backlog. */
@Injectable()
export class WaitlistRetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('WaitlistRetention');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (this.config.OUTBOX_POLL_MS > 0) {
      this.timer = setInterval(() => void this.tick(), EVERY_MS);
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.run();
    } catch (error) {
      this.logger.error('Waitlist retention failed', safeError(error));
    } finally {
      this.running = false;
    }
  }

  async run(now = Date.now()): Promise<number> {
    // A search may span several zones or have no remaining offers. Its date stands
    // alone, so use one nightly clock for these alerts, even without any locations.
    const throughDate = nightlyCutoff(now, 'Europe/Warsaw');
    let alerts = 0;
    if (throughDate) {
      let count: number;
      do {
        count = await archiveSearchAlerts(this.prisma, { throughDate });
        alerts += count;
      } while (count === SEARCH_ALERT_BATCH);
      if (alerts) this.logger.log(`Anonymized ${alerts} search alerts`);
    }

    const zones = await this.prisma.location.groupBy({ by: ['timezone'] });
    let total = 0;
    for (const { timezone } of zones) {
      const cutoff = nightlyCutoff(now, timezone);
      if (!cutoff) continue;
      // One statement per batch. Other workers can take different rows. The required,
      // unique token hash becomes a UUID, which can never match a SHA-256 link hash.
      let count: number;
      do {
        count = await this.prisma.$executeRaw`
          WITH due AS (
            SELECT w.id FROM waitlist_entry w JOIN location l ON l.id = w.location_id
            WHERE l.timezone = ${timezone} AND w.date <= ${cutoff}::date AND w.anonymized_at IS NULL
            ORDER BY w.date, w.id LIMIT ${BATCH_SIZE}
            FOR UPDATE OF w SKIP LOCKED
          )
          UPDATE waitlist_entry w
          SET name = ${ANONYMIZED_NAME}, email = ${ANONYMIZED_EMAIL}, phone = NULL,
              token_hash = w.id::text, offer_token_hash = NULL, offer_appointment_id = NULL,
              anonymized_at = ${new Date(now)}
          FROM due WHERE w.id = due.id`;
        total += count;
      } while (count === BATCH_SIZE);
    }
    if (total) this.logger.log(`Anonymized ${total} waiting list entries`);
    return total + alerts;
  }
}
