import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { safeError } from '../common/safe-error';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { LoyaltyLedger } from '../loyalty/loyalty-ledger';
import { PrismaService } from '../prisma/prisma.service';
import { AppointmentWriter } from './appointment-writer';

export const COMPLETION_DELAY = 30 * 60_000;

export function completionCutoffs(now: Date) {
  return {
    endAt: { lte: new Date(now.getTime() - COMPLETION_DELAY) },
    // Only a backdated record can be newly created and already overdue. Give its
    // writer a minute to finish recording attendance before settling client funds.
    createdAt: { lte: new Date(now.getTime() - 60_000) },
  };
}

@Injectable()
export class AutoCompleteService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  private readonly log = new Logger(AutoCompleteService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly writer: AppointmentWriter,
    private readonly ledger: LoyaltyLedger,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}
  onModuleInit() {
    if (this.config.OUTBOX_POLL_MS > 0) {
      this.timer = setInterval(
        () => void this.tick(),
        Math.min(60_000, this.config.OUTBOX_POLL_MS),
      );
      this.timer.unref();
    }
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.run();
    } catch (error) {
      this.log.error('Visit completion cycle failed', safeError(error));
    } finally {
      this.running = false;
    }
  }
  async run(now = new Date()) {
    const where = {
      status: 'confirmed' as const,
      // Task 609: the salon never accepted this visit, so the client did not come. Completing it
      // would take the client's reserved bonuses and ask for a review. Accepted later, it counts.
      approvalRequestedAt: null,
      ...completionCutoffs(now),
    };
    const visits = await this.prisma.appointment.findMany({
      where,
      orderBy: { endAt: 'asc' },
      take: 100,
      include: { location: true },
    });
    let completed = 0;
    for (const visit of visits) {
      try {
        const changed = await this.prisma.$transaction(async (tx) => {
          const result = await tx.appointment.updateMany({
            where: { ...where, id: visit.id, version: visit.version },
            data: { status: 'completed', autoCompletedAt: now, version: { increment: 1 } },
          });
          if (!result.count) return 0;
          await this.ledger.settleReservation(tx, visit, true);
          await this.writer.event(tx, visit.id, 'completed', 'system', null, {
            automatic: true,
            from: visit.status,
            to: 'completed',
            bonusGrosze: visit.reservedBonusGrosze,
          });
          return 1;
        });
        completed += changed;
      } catch (error) {
        this.log.error('Failed to complete visit ' + visit.id, safeError(error));
      }
    }
    return completed;
  }
}
