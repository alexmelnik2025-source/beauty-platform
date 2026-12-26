import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { z } from 'zod';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { Prisma, type Locale } from '../generated/prisma/client';
import { reminderStillPending } from '../reports/shift-reminders';
import { PrismaService } from '../prisma/prisma.service';
import { newOrderStillOpen } from '../staff-alerts/order-alerts';
import { isPushServiceEndpoint } from './push-hosts';
import { pushMessage } from './push-texts';
import { PushGoneError, PushSender } from './push.sender';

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
const MAX_ATTEMPTS = 3;
/** Older notifications are not pushed any more (the feed still has them). */
const PUSH_WINDOW_MINUTES = 60;

/** Devices kept per account; a new one beyond this replaces the one subscribed longest ago. */
export const MAX_DEVICES = 10;

interface ClaimedNotification {
  id: string;
  user_id: string;
  type: string;
  appointment_id: string | null;
  data: unknown;
  push_delivered_to: string[] | null;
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
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sender: PushSender,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (this.sender.publicKey === null) {
      this.logger.log('Push is off: VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not set');
      return;
    }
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

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.deliver();
    } catch (error) {
      this.logger.error('Push cycle failed', error instanceof Error ? error.stack : String(error));
    } finally {
      this.running = false;
    }
  }

  /** Pushes what is due. Returns how many notifications were handled. */
  async deliver(): Promise<number> {
    if (this.sender.publicKey === null) return 0;
    let handled = 0;
    let after: string | undefined;
    for (;;) {
      // Keep the lock until the delivery result is saved. Claim just one row
      // so other workers can proceed while this user's devices respond.
      const id: string | null = await this.prisma.$transaction(
        async (tx) => {
          const [row] = await tx.$queryRaw<ClaimedNotification[]>`
          SELECT n.id, n.user_id, n.type, n.appointment_id, n.data, n.push_delivered_to
          FROM notification n
          WHERE n.pushed_at IS NULL
            AND n.push_attempts < ${MAX_ATTEMPTS}
            AND n.created_at > now() - make_interval(mins => ${PUSH_WINDOW_MINUTES}::int)
            AND EXISTS (SELECT 1 FROM push_subscription s WHERE s.user_id = n.user_id)
            AND EXISTS (
              SELECT 1 FROM membership m
              WHERE m.user_id = n.user_id AND m.organization_id = n.organization_id
                AND m.status = 'active'
            )
            ${after ? Prisma.sql`AND n.id > ${after}::uuid` : Prisma.empty}
          ORDER BY n.id
          LIMIT 1
          FOR UPDATE SKIP LOCKED`;
          if (!row) return null;
          const done = await this.pushOne(tx, row);
          await tx.notification.update({
            where: { id: row.id },
            data: { pushAttempts: { increment: 1 }, ...(done ? { pushedAt: new Date() } : {}) },
          });
          return row.id;
        },
        { timeout: 40_000 },
      );
      if (!id) return handled;
      after = id;
      handled++;
    }
  }

  /** Sends one notification to every device of its user. True = done (no retry needed). */
  private async pushOne(tx: Prisma.TransactionClient, row: ClaimedNotification): Promise<boolean> {
    if (
      row.appointment_id &&
      ['appointment.booked', 'appointment.created', 'appointment.rescheduled'].includes(row.type)
    ) {
      const start = (row.data as { start?: string } | null)?.start;
      if (start) {
        const visit = await tx.appointment.findUnique({
          where: { id: row.appointment_id },
          select: { startAt: true, status: true },
        });
        if (!visit || visit.status === 'cancelled' || visit.startAt.toISOString() !== start)
          return true;
      }
    }
    if (
      row.type === 'settlement.reminder' &&
      !(await reminderStillPending(tx, row.user_id, row.data))
    )
      return true;
    if (row.type === 'shop.order_new' && !(await newOrderStillOpen(tx, row.data))) return true;
    const user = await tx.user.findUnique({
      where: { id: row.user_id },
      select: { locale: true, pushSubscriptions: true },
    });
    if (!user) return true;
    const message = pushMessage(user.locale as Locale, {
      type: row.type,
      appointmentId: row.appointment_id,
      data: row.data,
    });
    let failed = 0;
    const delivered = new Set(row.push_delivered_to ?? []);
    const before = delivered.size;
    const gone: Prisma.PushSubscriptionWhereInput[] = [];
    const reached: Prisma.PushSubscriptionWhereInput[] = [];
    // Send concurrently so the timeout is bounded by one device, not ten.
    await Promise.all(
      user.pushSubscriptions.map(async (subscription) => {
        const where = {
          id: subscription.id,
          userId: row.user_id,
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
          await this.sender.send(subscription, message);
          delivered.add(subscription.id);
          reached.push(where);
        } catch (error) {
          if (error instanceof PushGoneError) {
            gone.push(where);
          } else {
            failed += 1;
          }
        }
      }),
    );
    // A browser may have changed accounts while the push service was responding.
    if (gone.length) await tx.pushSubscription.deleteMany({ where: { OR: gone } });
    if (reached.length)
      await tx.pushSubscription.updateMany({
        where: { OR: reached },
        data: { lastSuccessAt: new Date() },
      });
    // Retry later only if some device could not be reached for a temporary reason; the devices
    // reached now are remembered, so the retry does not show the message on them a second time.
    if (failed > 0 && delivered.size > before) {
      await tx.notification.update({
        where: { id: row.id },
        data: { pushDeliveredTo: [...delivered] },
      });
    }
    return failed === 0;
  }
}
