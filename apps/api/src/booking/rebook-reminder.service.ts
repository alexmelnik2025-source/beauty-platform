import { notQueuedYet } from './queued';
import { queueMarketingAt } from './marketing-limit';
import { queueComebacks } from './comeback';
import { queueBuyAgain } from '../shop/buy-again-reminder';
import { queueCampaigns } from './rebook-reminder-campaigns';
import { safeError } from '../common/safe-error';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { notFound } from '../common/app-exception';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TOOK_PLACE_WHERE } from '../reviews/took-place';
import {
  customerFromToken,
  DAY_MS,
  REBOOK_REMINDER,
  REBOOK_WINDOW_DAYS,
  rebookCandidate,
  type RebookReminderNotification,
} from './rebook-reminder';

const EVERY_MS = 60 * 60_000;

/**
 * Task 165c: once an hour (on servers that run the background workers) queues "time for
 * your next visit" for visits that ended `rebookReminderDays` ago in salons that switched it
 * on — at most one email per visit (the queue's dedupe key). Tests call `run` directly.
 */
@Injectable()
export class RebookReminderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('RebookReminder');
  private timer: NodeJS.Timeout | undefined;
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
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const queued = await this.run();
      if (queued > 0) this.logger.log(`Queued ${queued} salon marketing emails`);
    } catch (error) {
      this.logger.error('Failed to queue rebooking reminders', safeError(error));
    } finally {
      this.running = false;
    }
  }

  /** Queues the emails due now; returns how many were queued. */
  async run(now = new Date()): Promise<number> {
    const locations = await this.prisma.location.findMany({
      where: { rebookReminderDays: { gt: 0 }, comebackEnabled: false },
      select: { id: true, rebookReminderDays: true },
    });
    let queued = 0;
    for (const location of locations) {
      const due = now.getTime() - location.rebookReminderDays * DAY_MS;
      const visits = await this.prisma.appointment.findMany({
        where: {
          locationId: location.id,
          ...TOOK_PLACE_WHERE,
          endAt: { lte: new Date(due), gt: new Date(due - REBOOK_WINDOW_DAYS * DAY_MS) },
          customer: {
            email: { not: null },
            anonymizedAt: null,
            // Whoever never agreed is not asked about one by one; the last word is checked below.
            consents: { some: { type: 'marketing', granted: true } },
          },
        },
        select: { id: true },
      });
      const ids = visits.map((visit) => visit.id);
      // A skipped one may be resumed below after the salon chose a longer delay.
      for (const id of await notQueuedYet(this.prisma, REBOOK_REMINDER, ids, {
        keepSkipped: true,
      })) {
        const visit = await rebookCandidate(this.prisma, id, now);
        if (!visit) continue;
        const dedupeKey = `${REBOOK_REMINDER}:${id}`;
        const payload: RebookReminderNotification = { appointmentId: id };
        const created = await this.prisma.notificationOutbox.createMany({
          data: [
            {
              type: REBOOK_REMINDER,
              payload: payload as unknown as Prisma.InputJsonValue,
              dedupeKey,
              nextAttemptAt: await queueMarketingAt(this.prisma, visit.customerId!, visit.location),
            },
          ],
          skipDuplicates: true,
        });
        queued += created.count;
        if (!created.count) {
          // A longer delay can move the due date past the original queue entry.
          // Only a first-attempt skip is known never to have reached the provider.
          const dueAt = new Date(
            visit.endAt.getTime() + visit.location.rebookReminderDays * DAY_MS,
          );
          const resumed = await this.prisma.notificationOutbox.updateMany({
            where: { dedupeKey, status: 'skipped', attempts: 1, nextAttemptAt: { lt: dueAt } },
            data: { status: 'pending', attempts: 0, nextAttemptAt: dueAt },
          });
          queued += resumed.count;
        }
      }
    }
    return (
      queued +
      (await queueCampaigns(this.prisma, now)) +
      (await queueComebacks(this.prisma, now)) +
      (await queueBuyAgain(this.prisma, now))
    );
  }

  /**
   * The "unsubscribe" link of the email: withdraws the client's marketing consent in that
   * salon (a new consent record, the history stays). Clicking it twice changes nothing more.
   */
  async unsubscribe(token: string, ip: string | null): Promise<{ salonName: string }> {
    const customerId = customerFromToken(this.config.JWT_ACCESS_SECRET, token);
    if (!customerId) throw notFound('Link');
    return this.prisma.$transaction(async (tx) => {
      // Serialize repeated clicks before reading the latest consent.
      await tx.$queryRaw`SELECT id FROM customer WHERE id = ${customerId}::uuid FOR UPDATE`;
      const customer = await tx.customer.findUnique({
        where: { id: customerId },
        include: {
          organization: {
            include: { locations: { orderBy: { createdAt: 'asc' }, take: 1 } },
          },
        },
      });
      if (!customer) throw notFound('Link');
      const salonName = customer.organization.locations[0]?.name ?? customer.organization.name;
      // Erased: nobody is written to any more, and the click must leave no address behind.
      if (customer.anonymizedAt) return { salonName };
      const last = await tx.consentRecord.findFirst({
        where: { customerId, type: 'marketing' },
        orderBy: { createdAt: 'desc' },
      });
      if (last?.granted) {
        await tx.consentRecord.create({
          data: {
            customerId,
            type: 'marketing',
            version: 'unsubscribe-link',
            granted: false,
            ip,
          },
        });
      }
      return { salonName };
    });
  }
}
