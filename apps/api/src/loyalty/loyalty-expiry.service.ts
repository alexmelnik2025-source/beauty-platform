import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { safeError } from '../common/safe-error';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { POINTS_EXPIRING, type PointsExpiringNotification } from '../booking/outbox.service';
import type { LoyaltyAccount, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, localToday, zonedToInstant } from '../scheduling/time';
import { optedOut } from '../visit-summary/visit-summary';
import { bonusBranch } from './bonus-currency';
import { LoyaltyLedger } from './loyalty-ledger';

// `through`: a sent daily total may cover deadlines that fall on different dates in a new zone.
type Warning = PointsExpiringNotification;

const warningKey = (id: string, expiresAt: string) => `${POINTS_EXPIRING}:${id}:${expiresAt}`;

const EVERY_MS = 60 * 60_000;
const DAY_MS = 86_400_000;
/** Clients with an email hear a week before their points expire (once for each date). */
export const WARN_DAYS = 7;

/** Show only spendable credit between the exact deadline and the next hourly run. */
export async function availableBalance(
  db: Prisma.TransactionClient,
  ledger: LoyaltyLedger,
  account: Pick<LoyaltyAccount, 'id' | 'balance' | 'reservedGrosze'> | null | undefined,
  now = new Date(),
): Promise<number> {
  if (!account) return 0;
  const available = account.balance - account.reservedGrosze;
  return available - (await ledger.dueBy(db, account.id, available, now));
}

/**
 * Takes points past their date off clients' balances (task 10f), once an hour on every
 * server that runs the background workers (OUTBOX_POLL_MS > 0). Each account is handled in
 * its own transaction with its row locked, so several servers never expire the same points
 * twice; tests call `run` directly.
 */
@Injectable()
export class LoyaltyExpiryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('LoyaltyExpiry');
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LoyaltyLedger,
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
      const { accounts, points, warned } = await this.run();
      if (points > 0 || warned > 0) {
        this.logger.log(`Expired ${points} points on ${accounts} accounts, warned ${warned}`);
      }
    } catch (error) {
      this.logger.error('Loyalty expiry failed', safeError(error));
    } finally {
      this.running = false;
    }
  }

  /**
   * Expires what is due now on every account that has points with a passed date, then queues
   * "your points expire soon" for clients whose points expire within a week.
   */
  async run(now = new Date()): Promise<{ accounts: number; points: number; warned: number }> {
    const candidates = await this.prisma.loyaltyAccount.findMany({
      where: {
        balance: { gt: 0 },
        transactions: { some: { expiresAt: { lte: now }, points: { gt: 0 } } },
      },
      select: { id: true },
    });
    let accounts = 0;
    let points = 0;
    for (const { id } of candidates) {
      const expired = await this.prisma.$transaction((tx) => this.ledger.expireDue(tx, id, now));
      if (expired > 0) {
        accounts += 1;
        points += expired;
      }
    }
    return { accounts, points, warned: await this.warn(now) };
  }

  /** One email for each account and expiry date; the email queue sends it from the salon. */
  private async warn(now: Date): Promise<number> {
    const until = new Date(now.getTime() + WARN_DAYS * DAY_MS);
    const soon: Prisma.LoyaltyTransactionWhereInput = {
      expiresAt: { gt: now, lte: until },
      points: { gt: 0 },
      type: { in: ['earn', 'adjust'] },
      reversedBy: { is: null },
    };
    const candidates = await this.prisma.loyaltyAccount.findMany({
      where: {
        balance: { gt: 0 },
        customer: { email: { not: null } },
        program: { enabled: true },
        transactions: { some: soon },
      },
      select: { id: true },
    });
    // Find legacy keys by payload once, without scanning the outbox for each account.
    // Also revisit pending mail if the last credit was spent or the client was erased.
    const history = await this.prisma.notificationOutbox.findMany({
      where: { type: POINTS_EXPIRING, status: { in: ['pending', 'sent'] } },
      select: { id: true, status: true, payload: true },
    });
    const accounts = new Map<string, string[]>(candidates.map(({ id }) => [id, []]));
    for (const row of history) {
      const { accountId } = row.payload as unknown as Warning;
      if (row.status === 'pending' && !accounts.has(accountId)) accounts.set(accountId, []);
      accounts.get(accountId)?.push(row.id);
    }
    let warned = 0;
    for (const [id, previousIds] of accounts) {
      warned += await this.prisma.$transaction((tx) => this.warnAccount(tx, id, soon, previousIds));
    }
    return warned;
  }

  private async warnAccount(
    tx: Prisma.TransactionClient,
    id: string,
    soon: Prisma.LoyaltyTransactionWhereInput,
    previousIds: string[],
  ): Promise<number> {
    // Serialize the balance read and the outbox decision with spends and other workers.
    await tx.$queryRaw`SELECT id FROM loyalty_account WHERE id = ${id}::uuid FOR UPDATE`;
    const account = await tx.loyaltyAccount.findUnique({
      where: { id },
      select: {
        currency: true,
        balance: true,
        reservedGrosze: true,
        customer: { select: { id: true, email: true, anonymizedAt: true } },
        // Use the same location as the email renderer for a shared salon account.
        program: {
          select: {
            enabled: true,
            organization: {
              select: {
                locations: {
                  orderBy: { createdAt: 'asc' },
                  select: { timezone: true, currency: true },
                },
              },
            },
          },
        },
        transactions: { where: soon, orderBy: { expiresAt: 'asc' }, select: { expiresAt: true } },
      },
    });
    if (!account) return 0;
    const zone =
      bonusBranch(account.program.organization.locations, account.currency)?.timezone ??
      'Europe/Warsaw';
    const available = account.balance - account.reservedGrosze;
    const wanted = new Map<string, Warning>();
    if (
      available > 0 &&
      account.program.enabled &&
      account.customer.email &&
      !account.customer.anonymizedAt &&
      !(await optedOut(tx, account.customer.id))
    ) {
      let previousDate: string | undefined;
      let previousDue = 0;
      for (const { expiresAt } of account.transactions) {
        if (!expiresAt) continue;
        const date = localToday(expiresAt.getTime(), zone);
        if (date === previousDate) continue;
        previousDate = date;

        // dueBy is cumulative. Include the whole local day even when the week ends mid-day.
        const end = new Date(zonedToInstant(addDays(date, 1), 0, zone) - 1);
        const due = await this.ledger.dueBy(tx, id, available, end);
        const points = due - previousDue;
        previousDue = due;
        if (points <= 0) continue;
        wanted.set(date, {
          accountId: id,
          points,
          expiresAt: expiresAt.toISOString(),
          through: end.toISOString(),
        });
        if (due === available) break;
      }
    }

    // A concurrent run may have created new rows while we waited for the account lock.
    const keys = account.transactions.flatMap(({ expiresAt }) =>
      expiresAt ? [warningKey(id, expiresAt.toISOString())] : [],
    );
    const existing = await tx.notificationOutbox.findMany({
      where: {
        type: POINTS_EXPIRING,
        status: { in: ['sent', 'pending'] },
        OR: [{ id: { in: previousIds } }, { dedupeKey: { in: keys } }],
      },
      select: { id: true, status: true, lockedUntil: true, payload: true },
    });
    // Legacy keys used UTC, then the salon's local date. Match the actual deadline
    // in the current zone. Sent or claimed mail takes precedence over pending copies.
    for (const row of existing) {
      if (row.status === 'pending' && !row.lockedUntil) continue;
      const sent = row.payload as unknown as Warning;
      wanted.delete(localToday(Date.parse(sent.expiresAt), zone));
      if (sent.through) {
        for (const [date, warning] of wanted) {
          if (warning.expiresAt >= sent.expiresAt && warning.expiresAt <= sent.through)
            wanted.delete(date);
        }
      }
    }
    for (const row of existing) {
      if (row.status !== 'pending' || row.lockedUntil) continue;
      const queued = row.payload as unknown as Warning;
      const date = localToday(Date.parse(queued.expiresAt), zone);
      const warning = wanted.get(date);
      wanted.delete(date);
      if (
        warning &&
        warning.points === queued.points &&
        warning.expiresAt === queued.expiresAt &&
        warning.through === queued.through
      )
        continue;
      // The sender may have claimed this row since the read. Never rewrite a claimed email.
      await tx.notificationOutbox.updateMany({
        where: { id: row.id, status: 'pending', lockedUntil: null },
        // A skipped email must not block a later warning if a coupon is cancelled.
        data: warning ? { payload: { ...warning } } : { status: 'skipped', dedupeKey: row.id },
      });
    }
    if (!wanted.size) return 0;
    const created = await tx.notificationOutbox.createMany({
      data: Array.from(wanted.values(), (warning) => ({
        type: POINTS_EXPIRING,
        payload: { ...warning },
        dedupeKey: warningKey(id, warning.expiresAt),
      })),
      skipDuplicates: true,
    });
    return created.count;
  }
}
