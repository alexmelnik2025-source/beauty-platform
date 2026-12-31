import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { notQueuedYet } from '../booking/queued';
import { safeError } from '../common/safe-error';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { REQUEST_WINDOW_HOURS } from '../reviews/review-request';
import {
  MAX_DELAY_HOURS,
  VISIT_SUMMARY,
  visitSummaryCandidate,
  type VisitSummaryNotification,
} from './visit-summary';

const EVERY_MS = 15 * 60_000;
const HOUR_MS = 3_600_000;

/**
 * «Czym Cię stylizowaliśmy»: every 15 minutes (on servers that run the background workers, like
 * "How was it?") queues the summary for completed visits with used products whose time has come —
 * at most one per visit (the queue's dedupe key). Tests call `run` directly.
 */
@Injectable()
export class VisitSummaryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('VisitSummary');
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
      if (queued > 0) this.logger.log(`Queued ${queued} visit summaries`);
    } catch (error) {
      this.logger.error('Failed to queue visit summaries', safeError(error));
    } finally {
      this.running = false;
    }
  }

  /** Queues the summaries due now; returns how many were queued. */
  async run(now = new Date()): Promise<number> {
    const earliest = now.getTime() - (MAX_DELAY_HOURS + REQUEST_WINDOW_HOURS) * HOUR_MS;
    const visits = await this.prisma.appointment.findMany({
      where: {
        status: 'completed',
        endAt: { lte: now, gt: new Date(earliest) },
        usedProducts: { some: {} },
        customer: { email: { not: null }, anonymizedAt: null },
      },
      select: { id: true },
    });
    let queued = 0;
    const ids = visits.map((visit) => visit.id);
    for (const id of await notQueuedYet(this.prisma, VISIT_SUMMARY, ids)) {
      if (!(await visitSummaryCandidate(this.prisma, id, now))) continue;
      const payload: VisitSummaryNotification = { appointmentId: id };
      const created = await this.prisma.notificationOutbox.createMany({
        data: [
          {
            type: VISIT_SUMMARY,
            payload: payload as unknown as Prisma.InputJsonValue,
            dedupeKey: `${VISIT_SUMMARY}:${id}`,
          },
        ],
        skipDuplicates: true,
      });
      queued += created.count;
    }
    return queued;
  }
}
