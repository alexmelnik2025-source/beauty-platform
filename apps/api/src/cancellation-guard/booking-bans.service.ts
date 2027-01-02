import { createHmac, hkdfSync } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { safeError } from '../common/safe-error';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { BookingBan, Customer, CustomerGuardRule, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** `prepay` is about the debt for missed visits, and that is not kept. */
const BANS: ReadonlySet<CustomerGuardRule> = new Set(['phone_only', 'approval']);
const KEPT_MONTHS = 24;
const EVERY_MS = 6 * 60 * 60_000;

export const isBan = (rule: CustomerGuardRule) => BANS.has(rule);

/** The last day a ban is kept; `since` is a date without a time. */
export function banEnds(since: Date): Date {
  const end = new Date(since);
  end.setUTCMonth(end.getUTCMonth() + KEPT_MONTHS);
  return end;
}

/**
 * A salon's ban on online booking after the client deleted their account (owner 02.01.2027). The
 * salon keeps an HMAC of the e-mail, the kind of ban and the day: no name, no phone, no link to the
 * erased card, and the marks of two salons for one person differ.
 *
 * The mark waits for that e-mail to be confirmed again and then moves onto the client's card, where
 * the salon sees and lifts it as any other rule; the mark itself is gone by then. An e-mail that
 * somebody only typed neither uses nor shows it.
 *
 * The key is derived from JWT_ACCESS_SECRET. When that secret is changed the old marks match nobody:
 * the bans are forgotten, nothing else breaks, and the rows leave with the usual clean-up.
 */
@Injectable()
export class BookingBansService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('BookingBans');
  private readonly key: Buffer;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.key = Buffer.from(
      hkdfSync('sha256', config.JWT_ACCESS_SECRET, 'beauty-platform', 'booking-ban-v1', 32),
    );
  }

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
    try {
      await this.deleteExpired();
    } catch (error) {
      this.logger.error('Cleaning up the booking bans failed', safeError(error));
    }
  }

  async deleteExpired(now = new Date()): Promise<number> {
    const { count } = await this.prisma.bookingBan.deleteMany({
      where: { since: { lte: tooOld(now) } },
    });
    return count;
  }

  /** The client deletes their account: the salon's ban on this card stays as a mark. */
  async keep(
    tx: Prisma.TransactionClient,
    card: Pick<Customer, 'organizationId' | 'guardRule'>,
    email: string,
  ): Promise<void> {
    if (!isBan(card.guardRule)) return;
    const key = {
      organizationId: card.organizationId,
      mark: this.mark(card.organizationId, email),
    };
    const ban = { rule: card.guardRule, since: new Date() };
    await tx.bookingBan.upsert({
      where: { organizationId_mark: key },
      create: { ...key, ...ban },
      update: ban,
    });
  }

  /** Only for a confirmed e-mail. */
  async find(
    organizationId: string,
    email: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<BookingBan | null> {
    return db.bookingBan.findFirst({
      where: {
        organizationId,
        mark: this.mark(organizationId, email),
        since: { gt: tooOld(new Date()) },
      },
    });
  }

  /** Every ban that waits for this confirmed e-mail; the client sees it in their own data. */
  async ofClient(email: string, db: Prisma.TransactionClient = this.prisma) {
    // A mark can be recognised only with its salon, so each salon that has any is tried.
    const salons = await db.bookingBan.findMany({
      distinct: ['organizationId'],
      select: { organizationId: true },
      orderBy: { organizationId: 'asc' },
    });
    if (!salons.length) return [];
    return db.bookingBan.findMany({
      where: {
        mark: { in: salons.map((s) => this.mark(s.organizationId, email)) },
        since: { gt: tooOld(new Date()) },
      },
      include: { organization: { select: { name: true } } },
      orderBy: { organizationId: 'asc' },
    });
  }

  /**
   * A card with this e-mail was made or used by somebody who confirmed the e-mail. A rule that the
   * salon has set on the card itself is newer than the mark and wins.
   */
  async putOnCard(tx: Prisma.TransactionClient, card: Customer): Promise<Customer> {
    if (!card.email || card.anonymizedAt) return card;
    const ban = await this.find(card.organizationId, card.email, tx);
    if (!ban) return card;
    await this.forget(tx, card.organizationId, card.email);
    if (card.guardRule !== 'salon') return card;
    return tx.customer.update({
      where: { id: card.id },
      data: { guardRule: ban.rule, version: { increment: 1 } },
    });
  }

  /** The salon typed the e-mail: it counts only when its owner has an account with it. */
  async putOnSalonsCard(tx: Prisma.TransactionClient, card: Customer): Promise<Customer> {
    if (!card.email) return card;
    const confirmed = await tx.person.count({ where: { email: card.email } });
    return confirmed ? this.putOnCard(tx, card) : card;
  }

  /** The salon lifted the ban, or erases the client itself. */
  async forget(
    tx: Prisma.TransactionClient,
    organizationId: string,
    email: string | null,
  ): Promise<void> {
    if (!email) return;
    await tx.bookingBan.deleteMany({
      where: { organizationId, mark: this.mark(organizationId, email) },
    });
  }

  private mark(organizationId: string, email: string): string {
    return createHmac('sha256', this.key)
      .update(`${organizationId}\n${email.trim().toLowerCase()}`)
      .digest('hex');
  }
}

function tooOld(now: Date): Date {
  const day = new Date(now);
  day.setUTCMonth(day.getUTCMonth() - KEPT_MONTHS);
  return day;
}
