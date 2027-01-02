import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { safeError } from '../common/safe-error';
import { z } from 'zod';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { OutboxStats } from '../common/system.responses';
import type { Locale, Prisma, PushSubscription } from '../generated/prisma/client';
import { reminderStillPending } from '../reports/shift-reminders';
import { PrismaService } from '../prisma/prisma.service';
import { voucherOrderStillWaiting } from '../staff-alerts/voucher-order-alerts';
import { mayStillBeTold } from '../staff-alerts/alert-membership';
import { newOrderStillOpen } from '../staff-alerts/order-alerts';
import { isPushServiceEndpoint } from './push-hosts';
import { outboxPushMessage, pushMessage } from './push-texts';
import { PushGoneError, PushSender, type PushMessage, type PushTarget } from './push.sender';

const base64url = z
  .string()
  .regex(/^[A-Za-z0-9_-]+=*$/)
  .min(8)
  .max(256);

export const subscribeSchema = z.object({
  endpoint: z
    .url({ protocol: /^https$/ })
    .max(2048)
    .refine(isPushServiceEndpoint, { message: 'must be an address of a browser push service' }),
  keys: z.object({ p256dh: base64url, auth: base64url }),
});
export type SubscribeInput = z.infer<typeof subscribeSchema>;

export const unsubscribeSchema = z.object({ endpoint: z.string().min(1).max(2048) });
export type UnsubscribeInput = z.infer<typeof unsubscribeSchema>;

/** A notification is tried at most this many times. */
const MAX_ATTEMPTS = 5;
/** Older notifications are not pushed any more (the feed still has them). */
const PUSH_WINDOW_MINUTES = 60;
/** Notifications sent at the same time by one server: a slow one keeps one place, not the queue. */
export const MAX_PARALLEL = 8;
/** One device may keep us this long, whatever the push service does with the connection. */
const SEND_LIMIT_MS = 35_000;
/** A server that took a notification and died gives it back after this long. */
const LEASE_SECONDS = 120;

/** Devices kept per account; a new one beyond this replaces the one subscribed longest ago. */
export const MAX_DEVICES = 10;

interface ClaimedNotification {
  id: string;
  user_id: string;
  organization_id: string;
  type: string;
  appointment_id: string | null;
  data: unknown;
  push_attempts: number;
}

/**
 * Push messages about appointments to the apps of the people in the salon.
 *
 * The notification feed is the source: every feed row is written in the same transaction
 * as the change, and this worker pushes rows that are not pushed yet. So a push goes out
 * only for a committed change, and a crashed server does not lose it (it is retried).
 * Only rows of the last hour are pushed — a late "new booking" is noise.
 */
@Injectable()
export class PushService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Push');
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sender: PushSender,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (this.sender.publicKey === null) return;
    if (this.config.OUTBOX_POLL_MS > 0) {
      this.timer = setInterval(() => void this.tick(), this.config.OUTBOX_POLL_MS);
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  publicKey(): { publicKey: string | null } {
    return { publicKey: this.sender.publicKey };
  }

  /**
   * Saves this device for push. The same device signed in as someone else moves to them.
   * At most MAX_DEVICES per account to bound the number of concurrent sends.
   */
  async subscribe(userId: string, input: SubscribeInput, userAgent?: string): Promise<void> {
    const data = {
      userId,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      userAgent: userAgent?.slice(0, 300) ?? null,
      // Subscribing again counts as the newest device.
      createdAt: new Date(),
    };
    await this.prisma.$transaction(async (tx) => {
      // Concurrent registrations must see the previous cap enforcement.
      await tx.$queryRaw`SELECT id FROM app_user WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
      await tx.pushSubscription.upsert({
        where: { endpoint: input.endpoint },
        create: { endpoint: input.endpoint, ...data },
        update: data,
      });
      const older = await tx.pushSubscription.findMany({
        where: { userId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: MAX_DEVICES,
        select: { id: true },
      });
      if (older.length > 0) {
        await tx.pushSubscription.deleteMany({
          where: { userId, id: { in: older.map((o) => o.id) } },
        });
      }
    });
  }

  /** Stops push on this device (own devices only). */
  async unsubscribe(userId: string, input: UnsubscribeInput): Promise<void> {
    await this.prisma.pushSubscription.deleteMany({
      where: { userId, endpoint: input.endpoint },
    });
  }

  /** Tests shorten it. */
  sendLimitMs = SEND_LIMIT_MS;
  private sending = 0;
  private claiming: Promise<unknown> = Promise.resolve();

  // Not waiting for the previous cycle: a slow device there must not hold back new notifications.
  private async tick(): Promise<void> {
    try {
      await this.deliver();
    } catch (error) {
      this.logger.error('Push cycle failed', safeError(error));
    }
  }

  /**
   * Pushes what is due, several notifications at a time (MAX_PARALLEL on this server, whoever
   * called). Returns how many notifications were handled.
   */
  async deliver(): Promise<number> {
    if (this.sender.publicKey === null) return 0;
    // Each notification is tried once per call; what failed waits for the next one.
    const taken: string[] = [];
    const workers: Promise<void>[] = [];
    const work = async (): Promise<void> => {
      while (this.sending < MAX_PARALLEL) {
        this.sending += 1;
        try {
          const row = await this.claim(taken);
          if (!row) return;
          taken.push(row.id);
          // While this one is on its way, a free place takes the next.
          workers.push(work());
          const done = await this.pushOne(row);
          await this.prisma.notification.updateMany({
            // A paused worker must not finish or release a newer attempt.
            where: { id: row.id, pushAttempts: row.push_attempts },
            data: { pushLockedUntil: null, ...(done ? { pushedAt: new Date() } : {}) },
          });
        } finally {
          this.sending -= 1;
        }
      }
    };
    workers.push(work());
    const errors: unknown[] = [];
    // The list grows while its workers run.
    for (let i = 0; i < workers.length; i += 1) {
      await workers[i]!.catch((error: unknown) => errors.push(error));
    }
    if (errors.length > 0) throw errors[0];
    return taken.length;
  }

  /**
   * Takes the next notification for this server until LEASE_SECONDS pass: no transaction or row
   * lock is open while the push service answers. One at a time per person, so their devices get
   * the messages in order and only their own messages wait for a device that does not answer.
   */
  private claim(taken: string[]): Promise<ClaimedNotification | null> {
    // One claim after another: two at once would not see that the other took the same person.
    const next = this.claiming.then(() => this.claimNext(taken));
    this.claiming = next.catch(() => undefined);
    return next;
  }

  private async claimNext(taken: string[]): Promise<ClaimedNotification | null> {
    const [row] = await this.prisma.$queryRaw<ClaimedNotification[]>`
      UPDATE notification
      SET push_attempts = push_attempts + 1,
          push_locked_until = now() + make_interval(secs => ${LEASE_SECONDS}::int)
      WHERE id = (
        SELECT n.id FROM notification n
        WHERE n.pushed_at IS NULL
          AND n.push_attempts < ${MAX_ATTEMPTS}
          AND n.created_at > now() - make_interval(mins => ${PUSH_WINDOW_MINUTES}::int)
          AND (n.push_locked_until IS NULL OR n.push_locked_until < now())
          AND n.id <> ALL(${taken}::uuid[])
          AND EXISTS (SELECT 1 FROM push_subscription s WHERE s.user_id = n.user_id)
          AND EXISTS (
            SELECT 1 FROM membership m
            WHERE m.user_id = n.user_id AND m.organization_id = n.organization_id
              AND m.status = 'active'
          )
          AND NOT EXISTS (
            SELECT 1 FROM notification busy
            WHERE busy.user_id = n.user_id AND busy.push_locked_until > now()
              AND busy.created_at > now() - make_interval(mins => ${PUSH_WINDOW_MINUTES + 10}::int)
          )
        ORDER BY n.push_attempts, n.id
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, user_id, organization_id, type, appointment_id, data, push_attempts`;
    return row ?? null;
  }

  /** A platform alert has no salon or feed row. Use the same verified allowlist as the admin page. */
  async alertOutbox(stats: OutboxStats): Promise<void> {
    const emails = this.config.PLATFORM_ADMIN_EMAILS;
    if (this.sender.publicKey === null || !emails.length) return;
    const admins = await this.prisma.user.findMany({
      where: { email: { in: emails }, emailVerifiedAt: { not: null } },
      select: { id: true, locale: true, pushSubscriptions: true },
    });
    await Promise.all(
      admins.map(async (admin) => {
        const message = outboxPushMessage(admin.locale, stats);
        if (!(await this.sendToDevices(admin.id, admin.pushSubscriptions, message))) {
          this.logger.warn('Could not deliver the queue alert to every device');
        }
      }),
    );
  }

  /** One device, with a hard limit: the request may still be open, but nobody waits for it. */
  private async send(target: PushTarget, message: PushMessage): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('push timed out')), this.sendLimitMs);
      timer.unref();
    });
    try {
      await Promise.race([this.sender.send(target, message), limit]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Sends one notification to every device of its user. True = done (no retry needed). */
  private async pushOne(row: ClaimedNotification): Promise<boolean> {
    if (
      row.appointment_id &&
      ['appointment.booked', 'appointment.created', 'appointment.rescheduled'].includes(row.type)
    ) {
      const start = (row.data as { start?: string } | null)?.start;
      if (start) {
        const visit = await this.prisma.appointment.findUnique({
          where: { id: row.appointment_id },
          select: { startAt: true, status: true },
        });
        if (!visit || visit.status === 'cancelled' || visit.startAt.toISOString() !== start)
          return true;
      }
    }
    if (
      row.type === 'settlement.reminder' &&
      !(await reminderStillPending(this.prisma, row.user_id, row.data))
    )
      return true;
    if (row.type === 'shop.order_new' && !(await newOrderStillOpen(this.prisma, row.data)))
      return true;
    if (
      row.type === 'voucher.order_new' &&
      !(await voucherOrderStillWaiting(this.prisma, row.data))
    )
      return true;
    // Last, right before sending: the access or the right may be gone since the row was made.
    const recipient = {
      userId: row.user_id,
      organizationId: row.organization_id,
      type: row.type,
      data: row.data,
    };
    if (!(await mayStillBeTold(this.prisma, recipient))) return true;
    // The checks above can outlive a lease. Only start a send if this attempt still
    // owns the row for the full send timeout. Read the latest device receipts with it.
    const current = await this.prisma.notification.findUnique({
      where: {
        id: row.id,
        pushAttempts: row.push_attempts,
        pushedAt: null,
      },
      select: {
        pushLockedUntil: true,
        pushDeliveredTo: true,
        user: { select: { locale: true, pushSubscriptions: true } },
      },
    });
    if (
      !current?.pushLockedUntil ||
      current.pushLockedUntil.getTime() <= Date.now() + this.sendLimitMs
    )
      return false;
    const { user } = current;
    const locationId = z
      .uuid()
      .safeParse((row.data as { locationId?: unknown } | null)?.locationId);
    const salon = locationId.success
      ? await this.prisma.location.findUnique({
          where: { id: locationId.data },
          select: { timezone: true },
        })
      : null;
    const message = pushMessage(
      user.locale as Locale,
      { type: row.type, appointmentId: row.appointment_id, data: row.data },
      salon?.timezone,
    );
    return this.sendToDevices(row.user_id, user.pushSubscriptions, message, {
      id: row.id,
      deliveredTo: current.pushDeliveredTo,
    });
  }

  private async sendToDevices(
    userId: string,
    subscriptions: PushSubscription[],
    message: PushMessage,
    feed?: { id: string; deliveredTo: string[] },
  ): Promise<boolean> {
    let failed = 0;
    const delivered = new Set(feed?.deliveredTo);
    const gone: Prisma.PushSubscriptionWhereInput[] = [];
    const reached: Prisma.PushSubscriptionWhereInput[] = [];
    // Send concurrently so the timeout is bounded by one device, not ten.
    await Promise.all(
      subscriptions.map(async (subscription) => {
        const where = {
          id: subscription.id,
          userId,
          createdAt: subscription.createdAt,
        };
        // Already got it on an earlier attempt (another device failed then).
        if (delivered.has(subscription.id)) return;
        // Saved before only push-service addresses were accepted: never called, forgotten.
        if (!isPushServiceEndpoint(subscription.endpoint)) {
          gone.push(where);
          return;
        }
        try {
          await this.send(subscription, message);
        } catch (error) {
          if (error instanceof PushGoneError) {
            gone.push(where);
          } else {
            failed += 1;
          }
          return;
        }
        reached.push(where);
        if (!feed) return;
        // Remembered at once, not after the slowest device: neither a retry nor another server
        // after a crash shows the message on this one a second time.
        await this.prisma.$executeRaw`
          UPDATE notification
          SET push_delivered_to = array_append(push_delivered_to, ${subscription.id}::uuid)
          WHERE id = ${feed.id}::uuid AND ${subscription.id}::uuid <> ALL(push_delivered_to)`;
      }),
    );
    // A browser may have changed accounts while the push service was responding.
    if (gone.length) await this.prisma.pushSubscription.deleteMany({ where: { OR: gone } });
    if (reached.length)
      await this.prisma.pushSubscription.updateMany({
        where: { OR: reached },
        data: { lastSuccessAt: new Date() },
      });
    // Retry later only if some device could not be reached for a temporary reason.
    return failed === 0;
  }
}
