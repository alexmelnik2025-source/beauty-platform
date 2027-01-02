import { addressText } from '../common/usa';
import { plusTax } from '../reports/sales-tax';
import { CancellationGuardService } from '../cancellation-guard/cancellation-guard.service';
import { channelOpen } from '../common/platform-access';
import { PLATFORM_ACCESS_MAIL, platformAccessMail } from '../admin/platform-access.mail';
import {
  VISIT_PICKUP,
  visitPickupNotice,
  type VisitPickupPayload,
} from '../shop/visit-pickup-notice';
import { buyAgainMail, type BuyAgainPayload } from '../shop/buy-again-reminder';
import { MASTER_PICKS } from '../shop/master-picks';
import { safeError } from '../common/safe-error';
import { masterPicksMail } from '../shop/master-picks-mail';
import { comebackMail } from './comeback';
import { BUY_AGAIN, COMEBACK, isMarketing, takeMarketingTurn } from './marketing-limit';
import { AvailabilityService } from '../scheduling/availability.service';
import {
  BIRTHDAY,
  Postponed,
  WINBACK,
  type BirthdayPayload,
  birthdayMessages,
  winbackMail,
} from './rebook-reminder-campaigns';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { generateToken, hashToken } from '../common/crypto';
import type { FailedEmail, OutboxStats } from '../common/system.responses';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { Locale, Prisma } from '../generated/prisma/client';
import { renderVisitChange, sameVisit, visitState, type VisitState } from '../mail/visit-change';
import { addUsedProducts } from '../mail/used-products';
import { ClientPushService, type ClientPushNotice } from '../client-push/client-push.service';
import {
  appointmentPushText,
  isAppointmentPushType,
  waitlistOfferPushText,
} from '../client-push/client-push.texts';
import {
  creditDueBy,
  REFERRAL_REWARD,
  type ReferralRewardPayload,
} from '../loyalty/loyalty-ledger';
import { bonusBranch } from '../loyalty/bonus-currency';
import { referralRewardPush } from '../loyalty/referral';
import {
  SEARCH_ALERT,
  searchAlertMail,
  type SearchAlertNotification,
} from '../client/search-alert-outbox';
import {
  canSendWaitlist,
  holdMinutesFor,
  minutesOfDay,
  timeOfDay,
  waitlistDeadline,
} from '../waitlist/waitlist-rules';
import {
  optedOut,
  VISIT_SUMMARY,
  visitSummaryCovers,
  visitSummaryMessages,
  type VisitSummaryNotification,
} from '../visit-summary/visit-summary';
import { MailService, maskEmails, type MailMessage } from '../mail/mail.service';
import {
  renderWaitlistFreeEmail,
  renderWaitlistJoinedEmail,
  renderWaitlistOfferEmail,
} from '../waitlist/waitlist-templates';
import {
  releaseUnsentOffer,
  WAITLIST_FREE,
  WAITLIST_JOINED,
  WAITLIST_OFFER,
  type WaitlistNotification,
} from '../waitlist/waitlist-outbox';
import { activeMembership } from '../organizations/membership-access';
import { membershipPermissions } from '../organizations/permissions';
import { PushService } from '../push/push.service';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, instantToLocal, localToday, zonedToInstant } from '../scheduling/time';
import {
  formatPrice,
  withPlusTax,
  formatWhen,
  renderAppointmentEmail,
  renderPointsExpiringEmail,
  type NotificationKind,
} from './booking-templates';
import {
  REVIEW_REQUEST,
  reviewRequestMail,
  type ReviewRequestNotification,
} from '../reviews/review-request';
import { manageLinkExpiry } from './manage-link';
import { REBOOK_REMINDER, rebookMail, type RebookReminderNotification } from './rebook-reminder';
import {
  dailyMail,
  STAFF_DAILY_REPORT,
  type DailyMailPayload,
} from '../staff-alerts/daily-report-mail';
import {
  monthlyMail,
  STAFF_MONTHLY_STATEMENT,
  STAFF_MONTHLY_SUMMARY,
  type MonthlyMailPayload,
} from '../staff-alerts/monthly';
import {
  CLIENT_NO_SHOW_REBOOK,
  noShowRebookMail,
  type NoShowRebookPayload,
} from '../staff-alerts/no-show-offer';
import {
  STAFF_SYNC_FAILED,
  syncFailedMail,
  type SyncFailedPayload,
} from '../staff-alerts/sync-failed-mail';

export interface AppointmentNotification {
  appointmentId: string;
  /** The appointment version the message is about; stale messages are skipped. */
  version: number;
  reason?: string | null;
  /** The salon's letter about a visit cancelled by the client's deletion of their account. */
  accountDeleted?: true;
  change?: { before: VisitState; after: VisitState };
  /**
   * Task 623: reminders only — the visit start (ms) the reminder is for. The reminder stays
   * valid while the visit is at that time, whatever else changed (a discount, a note).
   */
  startAt?: number;
}

const MAX_ATTEMPTS = 5;
/**
 * A claimed email is locked for 5 minutes — far longer than one send may take
 * (SEND_TIMEOUT_MS = 1 min) — so another server never takes it while it is being sent.
 * Emails are claimed one at a time for the same reason.
 */
export const LOCK_SECONDS = 300;
/** Sent and skipped rows are kept 30 days, failed ones 90 days (to investigate). */
const KEEP_SENT_DAYS = 30;
const KEEP_FAILED_DAYS = 90;
const CLEANUP_EVERY_MS = 60 * 60_000;
const ALERT_CHECK_EVERY_MS = 5 * 60_000;
const ALERT_REPEAT_MS = 60 * 60_000;

export type { FailedEmail, OutboxStats } from '../common/system.responses';

interface ClaimedRow {
  id: string;
  type: string;
  payload: AppointmentNotification & { deliveredTo?: string[] };
  attempts: number;
  next_attempt_at: Date;
  pushed_at: Date | null;
  dedupe_key: string;
}

/** Filled by `render` when the client's phone also gets a push for the email. */
interface PushSlot {
  push?: ClientPushNotice;
  waitlistZone?: string;
}

/**
 * Email queue (transactional outbox).
 * - `enqueue` is called inside the same transaction as the change, so a message is
 *   stored if and only if the change is committed.
 * - The worker claims rows with FOR UPDATE SKIP LOCKED (safe with several API
 *   instances), sends them, and retries failures with back-off.
 * - Each email carries an idempotency key (row id + recipient), so a retry after a
 *   crash between "sent" and "marked as sent" is recognised by the provider.
 */
@Injectable()
export class OutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Outbox');
  private timer: NodeJS.Timeout | undefined;
  private activePolls = 0;
  private lastCleanupAt = 0;
  private lastAlertCheckAt = 0;
  private lastAlertAt = 0;

  @Inject(CancellationGuardService)
  private readonly guard!: CancellationGuardService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly clientPush: ClientPushService,
    private readonly push: PushService,
    private readonly availability?: AvailabilityService,
  ) {}

  onModuleInit(): void {
    if (this.config.OUTBOX_POLL_MS > 0) {
      this.timer = setInterval(() => void this.tick(), this.config.OUTBOX_POLL_MS);
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async enqueue(
    tx: Prisma.TransactionClient,
    type: NotificationKind,
    payload: AppointmentNotification,
    options: { notBefore?: Date; dedupeKey?: string } = {},
  ): Promise<void> {
    await tx.notificationOutbox.createMany({
      data: [
        {
          type,
          payload: payload as unknown as Prisma.InputJsonValue,
          nextAttemptAt: options.notBefore ?? new Date(),
          dedupeKey: options.dedupeKey ?? `${type}:${payload.appointmentId}:${payload.version}`,
        },
      ],
      skipDuplicates: true,
    });
  }

  async enqueueSalonChange(
    tx: Prisma.TransactionClient,
    previous: Parameters<typeof visitState>[0] & {
      id: string;
      customerId: string | null;
    },
    version: number,
  ): Promise<void> {
    if (!previous.customerId || previous.startAt.getTime() <= Date.now()) return;
    const current = await tx.appointment.findUniqueOrThrow({
      where: { id: previous.id },
      include: { staff: true, service: true },
    });
    const before = visitState(previous);
    const after = visitState(current);
    if (sameVisit(before, after)) return;
    const payload = JSON.stringify({
      appointmentId: previous.id,
      version,
      change: { before, after },
    });
    // Allow ten seconds to undo plus a margin for the response and return trip.
    // Start at enqueue time, not the beginning of a potentially slow transaction.
    // The visit write serializes salon edits. Keep the first state until the worker
    // claims the email. A later edit then gets a fresh row and provider delivery key.
    await tx.$executeRaw`
      INSERT INTO notification_outbox AS q (id, type, payload, next_attempt_at, dedupe_key)
      VALUES (gen_random_uuid(), 'client_changed', ${payload}::jsonb, clock_timestamp() + interval '15 seconds', ${'client_changed:' + previous.id})
      ON CONFLICT (dedupe_key) DO UPDATE SET
        payload = CASE WHEN q.payload #> '{change,after}' = EXCLUDED.payload #> '{change,before}'
          THEN jsonb_set(EXCLUDED.payload, '{change,before}', q.payload #> '{change,before}')
          ELSE EXCLUDED.payload END,
        next_attempt_at = EXCLUDED.next_attempt_at`;
  }

  async enqueueReminder(tx: Prisma.TransactionClient, appointment: { id: string }): Promise<void> {
    // Serialize a concurrent change of reminder settings with this booking or move.
    await tx.$executeRaw`SELECT l.id FROM location l JOIN appointment a ON a.location_id = l.id
      WHERE a.id = ${appointment.id}::uuid FOR SHARE OF l`;
    for (const stage of ['client_reminder_days', 'client_reminder']) {
      await tx.$executeRaw`SELECT schedule_visit_reminders(NULL, ${appointment.id}::uuid, ${stage})`;
    }
  }

  /** One worker cycle: housekeeping, then send what is due. */
  private async tick(): Promise<void> {
    // Allow one more worker to pick up unrelated visits during a slow delivery.
    if (this.activePolls >= 2) return;
    this.activePolls++;
    try {
      if (this.activePolls === 2) {
        await this.drain();
        return;
      }
      await this.expireHolds();
      await this.drain();
      const now = Date.now();
      if (now - this.lastCleanupAt >= CLEANUP_EVERY_MS) {
        this.lastCleanupAt = now;
        await this.cleanup();
      }
      if (now - this.lastAlertCheckAt >= ALERT_CHECK_EVERY_MS) {
        this.lastAlertCheckAt = now;
        await this.checkAlerts();
      }
    } catch (error) {
      this.logger.error('Outbox cycle failed', safeError(error));
    } finally {
      this.activePolls--;
    }
  }

  /**
   * Marks holds whose 10 minutes are over as expired and erases contact details of
   * holds that were never confirmed (data minimisation). Slots are free the moment a
   * hold expires anyway — this only tidies up.
   */
  async expireHolds(): Promise<number> {
    const expired = await this.prisma.$executeRaw`
      UPDATE appointment SET status = 'expired', updated_at = now()
      WHERE status = 'held' AND hold_expires_at <= now()`;
    await this.prisma.$executeRaw`
      UPDATE appointment SET hold_contact = NULL
      WHERE status = 'expired' AND hold_contact IS NOT NULL AND updated_at < now() - interval '24 hours'`;
    // Client app: unused sign-in codes (they hold an email address) and expired sessions.
    await this.prisma
      .$executeRaw`DELETE FROM client_login_code WHERE expires_at < now() - interval '1 day'`;
    await this.prisma.$executeRaw`DELETE FROM client_session WHERE expires_at < now()`;
    // Business app: unused sign-in codes of salon accounts.
    await this.prisma
      .$executeRaw`DELETE FROM staff_login_code WHERE expires_at < now() - interval '1 day'`;
    return expired;
  }

  /**
   * Sends due messages. Returns how many rows were processed.
   * `afterSend` is a test hook that simulates a crash right after sending.
   */
  async drain(options: { afterSend?: () => void } = {}): Promise<number> {
    let processed = 0;
    for (;;) {
      // One email per claim: the lock covers exactly the email being sent.
      const rows = await this.prisma.$queryRaw<ClaimedRow[]>`
        UPDATE notification_outbox
        SET locked_until = now() + make_interval(secs => ${LOCK_SECONDS}::int), attempts = attempts + 1,
            dedupe_key = CASE WHEN type = 'client_changed' THEN id::text ELSE dedupe_key END
        WHERE id = (
          SELECT id FROM notification_outbox AS candidate
          WHERE status = 'pending' AND next_attempt_at <= now()
            AND (locked_until IS NULL OR locked_until < now())
            -- Include both in-flight messages and retries, but only for the same
            -- visit and audience. Reminders can share the confirmation's version.
            AND (candidate.type NOT IN ('client_rescheduled', 'client_changed',
                  'client_reminder', 'client_reminder_days', 'salon_client_rescheduled',
                  'client_cancelled', 'salon_client_cancelled')
              OR NOT EXISTS (
                SELECT 1 FROM notification_outbox AS earlier
                WHERE earlier.status = 'pending'
                  AND earlier.payload ->> 'appointmentId' = candidate.payload ->> 'appointmentId'
                  AND CASE
                    -- A cancellation supersedes queued retries. Only wait for a
                    -- delivery already in progress, not the next back-off period.
                    WHEN candidate.type IN ('client_cancelled', 'salon_client_cancelled') THEN
                      earlier.locked_until > now()
                      AND split_part(earlier.type, '_', 1) = split_part(candidate.type, '_', 1)
                    WHEN candidate.type = 'salon_client_rescheduled' THEN
                      earlier.type IN ('salon_new_booking', 'salon_client_rescheduled')
                      AND earlier.payload -> 'version' < candidate.payload -> 'version'
                    ELSE
                      earlier.type IN ('client_confirmation', 'client_rescheduled', 'client_changed')
                      AND (earlier.payload -> 'version' < candidate.payload -> 'version'
                        OR (candidate.type IN ('client_reminder', 'client_reminder_days')
                          AND earlier.payload -> 'version' = candidate.payload -> 'version'))
                  END
              ))
          ORDER BY next_attempt_at, id
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        RETURNING id, type, payload, attempts, next_attempt_at, pushed_at, dedupe_key`;
      if (rows.length === 0) return processed;

      for (const row of rows) {
        processed += 1;
        try {
          const slot: PushSlot = {};
          const messages = await this.render(row, slot);
          if (messages === null) {
            // A skipped warning must not block a later one, when a coupon is cancelled.
            if (row.type === POINTS_EXPIRING) {
              await this.prisma.notificationOutbox.update({
                where: { id: row.id },
                data: { dedupeKey: row.id },
              });
            }
            await this.finish(row.id, 'skipped');
            continue;
          }
          // N13: right before sending, so nothing else can take the client's turn in between.
          const notBefore = isMarketing(row.type) && (await takeMarketingTurn(this.prisma, row));
          if (notBefore) throw new Postponed(notBefore);
          // The push goes once, before the email: a retried email (provider down) does not
          // hold it back or send it again. Best effort — a push failure never fails the email.
          if (slot.push && !row.pushed_at) {
            await this.clientPush.notify(slot.push);
            await this.prisma.notificationOutbox.update({
              where: { id: row.id },
              data: { pushedAt: new Date() },
            });
          }
          // A slow push can finish after the salon's delivery window has closed.
          if (slot.waitlistZone && !canSendWaitlist(Date.now(), slot.waitlistZone)) {
            await this.finish(row.id, 'skipped');
            continue;
          }
          await this.sendMessages(row, messages);
          options.afterSend?.();
          await this.finish(row.id, 'sent');
        } catch (error) {
          if (error instanceof SimulatedCrash) throw error;
          if (error instanceof Postponed) {
            await this.prisma.notificationOutbox.update({
              where: { id: row.id },
              // Waiting is not a failed attempt.
              data: {
                nextAttemptAt: error.until,
                lockedUntil: null,
                attempts: { decrement: 1 },
              },
            });
            continue;
          }
          await this.retryLater(row, error);
        }
      }
    }
  }

  private async sendMessages(row: ClaimedRow, messages: MailMessage[]): Promise<void> {
    if (!row.type.startsWith('salon_')) {
      for (const [index, message] of messages.entries()) {
        await this.mail.sendWithDeadline(message, { idempotencyKey: `${row.id}-${index}` });
      }
      return;
    }

    // Recheck membership on every attempt. Keep only hashes, never addresses or
    // positions in a list that may change. One refusal must not stop other copies.
    const delivered = new Set(row.payload.deliveredTo);
    const results = await Promise.allSettled(
      messages.map(async (message) => {
        const recipient = hashToken(message.to);
        if (delivered.has(recipient)) return;
        await this.mail.sendWithDeadline(message, { idempotencyKey: `${row.id}-${recipient}` });
        delivered.add(recipient);
      }),
    );
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) {
      row.payload.deliveredTo = [...delivered];
      throw failure.reason;
    }
  }

  private async finish(id: string, status: 'sent' | 'skipped'): Promise<void> {
    await this.prisma.notificationOutbox.update({
      where: { id },
      data: { status, sentAt: status === 'sent' ? new Date() : null, lockedUntil: null },
    });
  }

  private async retryLater(row: ClaimedRow, error: unknown): Promise<void> {
    // Provider messages may quote the recipient: never store or log addresses.
    const message = maskEmails(error instanceof Error ? error.message : String(error));
    const failed = row.attempts >= MAX_ATTEMPTS;
    // 30 s, 2 min, 4.5 min, 8 min…
    const delayMs = row.attempts * row.attempts * 30_000;
    await this.prisma.notificationOutbox.update({
      where: { id: row.id },
      data: {
        status: failed ? 'failed' : 'pending',
        ...(row.payload.deliveredTo && {
          payload: row.payload as unknown as Prisma.InputJsonValue,
        }),
        lastError: Array.from(message.slice(0, 1000)).slice(0, 500).join(''),
        lockedUntil: null,
        // Nothing more is tried: the administrator sees this as the time of the last attempt.
        nextAttemptAt: new Date(Date.now() + (failed ? 0 : delayMs)),
      },
    });
    if (failed) {
      this.logger.error(`Giving up on email ${row.id} after ${row.attempts} attempts`);
    }
  }

  // ── Housekeeping, monitoring and manual retry ─────────

  /** Keep campaign keys permanently and delivered first reminders through the longest follow-up window. */
  async cleanup(): Promise<number> {
    return this.prisma.$executeRaw`
      DELETE FROM notification_outbox
      WHERE type NOT IN (${BIRTHDAY}, ${WINBACK}, ${COMEBACK}) AND (
        (type = ${REBOOK_REMINDER} AND status = 'sent'
          AND sent_at < now() - interval '373 days')
        OR (type <> ${REBOOK_REMINDER} AND status = 'sent'
          AND created_at < now() - make_interval(days => ${KEEP_SENT_DAYS}::int))
        OR (status = 'skipped' AND created_at < now() - make_interval(days => ${KEEP_SENT_DAYS}::int))
         OR (status = 'failed' AND created_at < now() - make_interval(days => ${KEEP_FAILED_DAYS}::int)))`;
  }

  /** Queue health for the administrator page and alerts. */
  async stats(): Promise<OutboxStats> {
    const [row] = await this.prisma.$queryRaw<
      {
        pending: number;
        due: number;
        oldest_due_seconds: number | null;
        failed: number;
        sent_24h: number;
      }[]
    >`
      SELECT
        count(*) FILTER (WHERE status = 'pending')::int AS pending,
        count(*) FILTER (WHERE status = 'pending' AND next_attempt_at <= now())::int AS due,
        floor(extract(epoch FROM now() - min(next_attempt_at) FILTER (
          WHERE status = 'pending' AND next_attempt_at <= now())))::int AS oldest_due_seconds,
        count(*) FILTER (WHERE status = 'failed')::int AS failed,
        count(*) FILTER (WHERE status = 'sent' AND sent_at > now() - interval '24 hours')::int AS sent_24h
      FROM notification_outbox`;
    const oldestDueSeconds = row?.oldest_due_seconds ?? 0;
    const problems: string[] = [];
    if ((row?.failed ?? 0) > 0) problems.push('failed');
    if (oldestDueSeconds > this.config.OUTBOX_ALERT_AFTER_MINUTES * 60) problems.push('stuck');
    return {
      status: problems.length === 0 ? 'ok' : 'warning',
      problems,
      pending: row?.pending ?? 0,
      due: row?.due ?? 0,
      oldestDueSeconds,
      failed: row?.failed ?? 0,
      sentLast24h: row?.sent_24h ?? 0,
    };
  }

  /** Emails that were given up on, newest first. No addresses: only type and appointment. */
  async listFailed(limit = 100): Promise<FailedEmail[]> {
    const rows = await this.prisma.notificationOutbox.findMany({
      where: { status: 'failed' },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map((r) => ({
      id: r.id,
      type: r.type,
      appointmentId: (r.payload as unknown as AppointmentNotification).appointmentId ?? null,
      attempts: r.attempts,
      lastError: r.lastError,
      createdAt: r.createdAt.toISOString(),
      lastAttemptAt: r.nextAttemptAt.toISOString(),
    }));
  }

  /** Puts failed emails back in the queue with fresh attempts. Same keys: no duplicates. */
  async retryFailed(ids: string[] | 'all'): Promise<number> {
    if (ids === 'all') {
      return this.prisma.$executeRaw`
        UPDATE notification_outbox
        SET status = 'pending', attempts = 0, next_attempt_at = now(), locked_until = NULL
        WHERE status = 'failed'`;
    }
    return this.prisma.$executeRaw`
      UPDATE notification_outbox
      SET status = 'pending', attempts = 0, next_attempt_at = now(), locked_until = NULL
      WHERE status = 'failed' AND id = ANY(${ids}::uuid[])`;
  }

  /**
   * Logs an error and alerts platform administrators by email and Web Push when emails failed or are
   * stuck. At most once an hour per server; the hourly idempotency key makes a
   * provider like Resend drop the copies sent by other servers.
   */
  async checkAlerts(now = Date.now()): Promise<boolean> {
    const stats = await this.stats();
    if (stats.status === 'ok') return false;
    if (now - this.lastAlertAt < ALERT_REPEAT_MS) return false;
    this.lastAlertAt = now;
    const summary = `Email queue: ${stats.problems.join(', ')} — failed ${stats.failed}, due ${stats.due}, oldest due ${Math.round(stats.oldestDueSeconds / 60)} min`;
    this.logger.error(summary);
    // Neither channel should have to wait for the other (SMTP itself may be down).
    await Promise.all([
      this.push.alertOutbox(stats).catch((error: unknown) => {
        this.logger.error('Could not push the queue alert', safeError(error));
      }),
      this.emailAlerts(summary, Math.floor(now / ALERT_REPEAT_MS)),
    ]);
    return true;
  }

  private async emailAlerts(summary: string, hour: number): Promise<void> {
    for (const to of this.config.PLATFORM_ADMIN_EMAILS) {
      try {
        await this.mail.sendWithDeadline(
          {
            to,
            subject: 'VIBNI: problem with the email queue',
            text: `${summary}\n\nOpen ${this.config.APP_WEB_URL}/pl/app/admin/outbox to see and resend failed emails.`,
          },
          { idempotencyKey: `outbox-alert-${hour}-${to}` },
        );
      } catch (error) {
        this.logger.error('Could not send the queue alert', safeError(error));
      }
    }
  }

  /**
   * "Your points expire soon" to the client, from the salon. Built from the account as it is
   * now: only what is still unspent, not held for a visit and still expires on that day.
   */
  private async renderPointsExpiring(row: ClaimedRow): Promise<MailMessage[] | null> {
    const payload = row.payload as unknown as PointsExpiringNotification;
    const account = await this.prisma.loyaltyAccount.findUnique({
      where: { id: payload.accountId },
      include: {
        customer: true,
        program: {
          include: {
            organization: {
              include: { locations: { orderBy: { createdAt: 'asc' } } },
            },
          },
        },
      },
    });
    const email = account?.customer.email;
    if (!account || !email || account.customer.anonymizedAt || !account.program.enabled)
      return null;
    if (await optedOut(this.prisma, account.customer.id)) return null;
    const organization = account.program.organization;
    const location = bonusBranch(organization.locations, account.currency);
    const salonName = location?.name ?? organization.name;
    const locale = account.customer.locale;
    const timeZone = location?.timezone ?? 'Europe/Warsaw';
    const expiresAt = new Date(payload.expiresAt);
    // The mail names one day's total; mails queued before `through` cover that local day.
    const nextDay = addDays(localToday(expiresAt.getTime(), timeZone), 1);
    const through = payload.through
      ? new Date(payload.through)
      : new Date(zonedToInstant(nextDay, 0, timeZone) - 1);
    // Already past ones do not expire "soon", also before the hourly job takes them off.
    const before = new Date(Math.max(expiresAt.getTime() - 1, Date.now()));
    const available = account.balance - account.reservedGrosze;
    const points =
      (await creditDueBy(this.prisma, account.id, available, through)) -
      (await creditDueBy(this.prisma, account.id, available, before));
    if (points <= 0) return null;
    const { subject, text } = renderPointsExpiringEmail(locale, {
      salonName,
      points,
      currency: account.currency,
      expiresAt,
      timeZone,
    });
    return [
      {
        to: email,
        subject,
        text,
        lang: locale,
        senderName: salonName,
        ...(location?.email ? { replyTo: location.email } : {}),
      },
    ];
  }

  /**
   * Task 50: "you are on the waiting list" (with the link to leave it) and "a time has become
   * free" (with the booking link). The leave link's token is made here: only the email has it.
   * Nothing is sent once the client has left the list.
   */
  private async renderWaitlist(row: ClaimedRow, slot: PushSlot): Promise<MailMessage[] | null> {
    const payload = row.payload as unknown as WaitlistNotification;
    const entry = await this.prisma.waitlistEntry.findUnique({
      where: { id: payload.entryId, location: channelOpen('booking') },
      include: { location: true, service: true, staff: true },
    });
    if (!entry || entry.anonymizedAt || entry.status === 'cancelled') return null;
    if (row.type !== WAITLIST_JOINED && !(await this.guard.canOfferWaitlist(entry))) return null;
    const locale = entry.locale;
    const details = {
      salonName: entry.location.name,
      serviceName: entry.service.name,
      staffName: entry.staff?.displayName ?? null,
      date: entry.date.toISOString().slice(0, 10),
      timeZone: entry.location.timezone,
      // Owner 08.12.2026: the client's "od – do", when they gave one.
      window:
        entry.windowFrom !== null && entry.windowTo !== null
          ? `${timeOfDay(entry.windowFrom)}–${timeOfDay(entry.windowTo)}`
          : null,
    };
    const web = this.config.APP_WEB_URL;
    let mail: { subject: string; text: string };
    if (row.type === WAITLIST_JOINED) {
      const token = generateToken();
      const { count } = await this.prisma.waitlistEntry.updateMany({
        where: { id: entry.id, anonymizedAt: null },
        data: { tokenHash: hashToken(token) },
      });
      if (!count) return null;
      mail = renderWaitlistJoinedEmail(
        locale,
        details,
        `${web}/${locale}/w/${token}`,
        holdMinutesFor(entry),
      );
    } else if (row.type === WAITLIST_OFFER) {
      const appointmentId = entry.offerAppointmentId;
      // An old retry must never send (or release) the next offer to the same entry.
      if (
        entry.status !== 'offered' ||
        !appointmentId ||
        !entry.offerExpiresAt ||
        row.dedupe_key !== `${WAITLIST_OFFER}:${entry.id}:${appointmentId}`
      )
        return null;
      const held = await this.prisma.appointment.findUnique({
        where: { id: appointmentId, status: 'held' },
        select: { startAt: true, holdExpiresAt: true, staff: { select: { displayName: true } } },
      });
      const now = Date.now();
      const first = !entry.offerTokenHash;
      const deadline =
        held?.holdExpiresAt && canSendWaitlist(now, entry.location.timezone)
          ? waitlistDeadline(
              now,
              held.startAt.getTime(),
              Math.min(held.holdExpiresAt.getTime(), entry.offerExpiresAt.getTime()),
              first ? (payload.holdMinutes ?? holdMinutesFor(entry)) : null,
            )
          : null;
      if (!held || !deadline) {
        if (first)
          await this.prisma.$transaction((tx) => releaseUnsentOffer(tx, entry.id, appointmentId));
        return null;
      }
      const token = generateToken();
      const offerTokenHash = hashToken(token);
      const expiresAt = new Date(deadline);
      const ready = await this.prisma.$transaction(async (tx) => {
        if (first) {
          const updated = await tx.appointment.updateMany({
            where: { id: appointmentId, status: 'held', holdExpiresAt: held.holdExpiresAt },
            data: { holdExpiresAt: expiresAt },
          });
          if (!updated.count) return false;
        }
        const marked = await tx.waitlistEntry.updateMany({
          where: {
            id: entry.id,
            anonymizedAt: null,
            status: 'offered',
            offerAppointmentId: appointmentId,
            offerTokenHash: entry.offerTokenHash,
          },
          data: {
            offerTokenHash,
            ...(first && { notifiedAt: new Date(now), offerExpiresAt: expiresAt }),
          },
        });
        return marked.count === 1;
      });
      if (!ready) return null;
      // The transaction may have waited for a concurrent update right at closing.
      if (!canSendWaitlist(Date.now(), entry.location.timezone)) {
        if (first)
          await this.prisma.$transaction((tx) =>
            releaseUnsentOffer(tx, entry.id, appointmentId, offerTokenHash),
          );
        return null;
      }
      slot.waitlistZone = entry.location.timezone;
      const minutes = Math.max(1, Math.round((deadline - now) / 60_000));
      mail = renderWaitlistOfferEmail(
        locale,
        { ...details, staffName: held.staff.displayName },
        payload.time ?? '',
        minutes,
        `${web}/${locale}/wo/${token}`,
      );
      // Owner 08.12.2026: the same offer on the client app's phones (signed in with this email);
      // the app shows it in "Moje wizyty" → waiting list with "Potwierdź" / "Odrzuć".
      slot.push = {
        email: entry.email,
        type: 'waitlist_offer',
        waitlistEntryId: entry.id,
        locale,
        text: (l) =>
          waitlistOfferPushText(l, {
            salonName: entry.location.name,
            serviceName: entry.service.name,
            date: details.date,
            time: payload.time ?? '',
            timeZone: details.timeZone,
            minutes,
          }),
      };
    } else {
      if (
        entry.status !== 'notified' ||
        (payload.notifiedAt !== undefined && payload.notifiedAt !== entry.notifiedAt?.getTime())
      )
        return null;
      const now = Date.now();
      const zone = entry.location.timezone;
      const times = (payload.times ?? []).filter(
        (time) => zonedToInstant(details.date, minutesOfDay(time), zone) > now,
      );
      if (
        !canSendWaitlist(now, zone) ||
        !times.length ||
        (entry.notifiedAt && localToday(entry.notifiedAt.getTime(), zone) !== localToday(now, zone))
      ) {
        // Don't replay yesterday's list. Free the dedupe key for a fresh availability check.
        await this.prisma.$transaction([
          this.prisma.notificationOutbox.update({
            where: { id: row.id },
            data: { dedupeKey: row.id, status: 'skipped' },
          }),
          this.prisma.waitlistEntry.updateMany({
            where: { id: entry.id, status: 'notified', notifiedAt: entry.notifiedAt },
            data: {
              status: 'waiting',
              notifiedAt: entry.previousNotifiedAt,
              previousNotifiedAt: null,
              notifiedStarts: [],
            },
          }),
        ]);
        return null;
      }
      const query = new URLSearchParams({ service: entry.serviceId });
      if (entry.staffId) query.set('staff', entry.staffId);
      mail = renderWaitlistFreeEmail(
        locale,
        details,
        times,
        `${web}/${locale}/b/${entry.location.slug}?${query}`,
      );
    }
    return [
      {
        to: entry.email,
        subject: mail.subject,
        text: mail.text,
        lang: locale,
        senderName: entry.location.name,
        ...(entry.location.email ? { replyTo: entry.location.email } : {}),
      },
    ];
  }

  /** Builds the emails from current data; null = nothing to send any more. */
  private async render(row: ClaimedRow, slot: PushSlot): Promise<MailMessage[] | null> {
    if (row.type === PLATFORM_ACCESS_MAIL)
      return platformAccessMail(
        this.prisma,
        (row.payload as unknown as { eventId: string }).eventId,
      );
    if (row.type === VISIT_PICKUP) {
      const notice = await visitPickupNotice(
        this.prisma,
        row.payload as unknown as VisitPickupPayload,
      );
      if (!notice) return null;
      slot.push = notice.push;
      return [notice.mail];
    }
    if (row.type === POINTS_EXPIRING) return this.renderPointsExpiring(row);
    if (row.type === STAFF_DAILY_REPORT)
      return dailyMail(this.prisma, row.payload as unknown as DailyMailPayload);
    if (row.type === STAFF_MONTHLY_SUMMARY || row.type === STAFF_MONTHLY_STATEMENT) {
      return monthlyMail(
        this.prisma,
        this.config,
        row.type,
        row.payload as unknown as MonthlyMailPayload,
      );
    }
    if (row.type === CLIENT_NO_SHOW_REBOOK) {
      return noShowRebookMail(
        this.prisma,
        this.config,
        row.payload as unknown as NoShowRebookPayload,
      );
    }
    if (row.type === STAFF_SYNC_FAILED) {
      return syncFailedMail(this.prisma, this.config, row.payload as unknown as SyncFailedPayload);
    }
    if (row.type === WAITLIST_JOINED || row.type === WAITLIST_FREE || row.type === WAITLIST_OFFER) {
      return this.renderWaitlist(row, slot);
    }
    if (row.type === SEARCH_ALERT) {
      const found = await searchAlertMail(
        this.prisma,
        this.config,
        row.payload as unknown as SearchAlertNotification,
      );
      if (!found) return null;
      slot.push = found.push;
      return [found.mail];
    }
    if (row.type === MASTER_PICKS)
      return masterPicksMail(this.prisma, this.config, row.payload.appointmentId);
    if (row.type === VISIT_SUMMARY) {
      const summary = await visitSummaryMessages(
        this.prisma,
        this.config,
        row.payload as unknown as VisitSummaryNotification,
      );
      if (!summary) return null;
      slot.push = summary.push;
      return [summary.mail];
    }
    if (row.type === REVIEW_REQUEST) {
      const review = await reviewRequestMail(
        this.prisma,
        this.config,
        row.payload as unknown as ReviewRequestNotification,
      );
      // The products used at the visit: in «Czym Cię stylizowaliśmy» when that covers the visit,
      // so the client does not get the same list twice.
      if (review?.[0] && !(await visitSummaryCovers(this.prisma, row.payload.appointmentId)))
        await addUsedProducts(
          this.prisma,
          this.config.APP_WEB_URL,
          row.payload.appointmentId,
          review[0],
        );
      return review;
    }
    if (row.type === BIRTHDAY) {
      const gift = await birthdayMessages(
        this.prisma,
        this.config,
        row.payload as unknown as BirthdayPayload,
      );
      if (!gift) return null;
      slot.push = gift.push;
      return gift.mail;
    }
    if (row.type === REFERRAL_REWARD) {
      // A push only: there is no email about a "Refer a friend" reward.
      const push = await referralRewardPush(
        this.prisma,
        row.payload as unknown as ReferralRewardPayload,
      );
      if (!push) return null;
      slot.push = push;
      return [];
    }
    if (row.type === COMEBACK)
      return comebackMail(this.prisma, this.config, this.availability!, row.payload.appointmentId);
    if (row.type === BUY_AGAIN)
      return buyAgainMail(this.prisma, this.config, row.payload as unknown as BuyAgainPayload);
    if (row.type === WINBACK) return winbackMail(this.prisma, this.config, row.payload);
    if (row.type === REBOOK_REMINDER) {
      return rebookMail(
        this.prisma,
        this.config,
        row.payload as unknown as RebookReminderNotification,
      );
    }
    const firstReminder = row.type === 'client_reminder_days';
    const kind = firstReminder ? 'client_reminder' : (row.type as NotificationKind);
    const appointment = await this.prisma.appointment.findUnique({
      where: { id: row.payload.appointmentId },
      include: {
        productReservations:
          kind === 'client_reminder'
            ? {
                where: { status: 'reserved' },
                select: { name: true, quantity: true },
                orderBy: { id: 'asc' },
              }
            : // "Dodaj produkt do wizyty": the salon puts aside what the client chose.
              kind === 'salon_new_booking' || kind === 'salon_approval_needed'
              ? {
                  where: { status: 'reserved', afterVisitPickup: false },
                  select: { name: true, quantity: true },
                  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                }
              : false,
        location: true,
        service: true,
        staff: true,
        customer: true,
      },
    });
    if (!appointment) return null;
    // Nothing is sent about an erased client, except which time became free (without a name) when
    // they cancelled by deleting their own account.
    if (appointment.customer?.anonymizedAt && !row.payload.accountDeleted) return null;

    if (
      (kind === 'client_awaiting_approval' || kind === 'salon_approval_needed') &&
      (appointment.status !== 'confirmed' || !appointment.approvalRequestedAt)
    )
      return null;

    const change = row.payload.change;
    if (
      row.type === 'client_changed' &&
      (!change ||
        appointment.status !== 'confirmed' ||
        appointment.startAt.getTime() <= Date.now() ||
        !sameVisit(change.after, visitState(appointment)) ||
        sameVisit(change.before, change.after))
    )
      return null;

    if (kind === 'client_reminder') {
      // A retry or queue delay can cross into quiet hours after scheduling.
      const now = Date.now();
      const { minute } = instantToLocal(now, appointment.location.timezone);
      if (minute < 8 * 60 || minute >= 21 * 60) return null;
      const stillValid =
        (firstReminder
          ? appointment.location.reminderDaysBefore
          : appointment.location.reminderHoursBefore) > 0 &&
        appointment.status === 'confirmed' &&
        // Task 161b: no reminder while the salon has yet to accept the visit.
        appointment.approvalRequestedAt === null &&
        // Task 623: still the same time (a discount or a note changes the version, not the
        // time); reminders queued before this change compare the version.
        (row.payload.startAt !== undefined
          ? appointment.startAt.getTime() === row.payload.startAt
          : appointment.version === row.payload.version) &&
        appointment.startAt.getTime() > now;
      if (!stillValid) return null;
    }
    // Task 623: a confirmation or new time delayed by retries is not sent for a visit that was
    // cancelled (or otherwise ended) meanwhile — it would carry a working link to it.
    if (
      (kind === 'client_confirmation' ||
        kind === 'client_rescheduled' ||
        kind === 'salon_new_booking' ||
        kind === 'salon_client_rescheduled') &&
      appointment.status !== 'confirmed'
    ) {
      return null;
    }

    const taxed = (await plusTax(this.prisma, appointment.location)).services;
    const details = (
      locale: Locale,
      manageLink?: string,
      calendarLink?: string,
      showPhone = true,
    ) => ({
      salonName: appointment.location.name,
      address: addressText(appointment.location),
      serviceName: appointment.service.name,
      staffName: appointment.staff.displayName,
      when: formatWhen(appointment.startAt, appointment.location.timezone, locale),
      timeZone: appointment.location.timezone,
      // What the client pays for the service: after a promo code, coupons or the tier discount.
      price: withPlusTax(
        formatPrice(
          appointment.priceGrosze - appointment.discountGrosze,
          appointment.location.currency,
          locale,
        ),
        taxed,
        locale,
      ),
      customerName: appointment.customer?.name ?? '',
      customerPhone: showPhone ? (appointment.customer?.phone ?? '') : '',
      manageLink,
      reminderStart: firstReminder ? appointment.startAt.toISOString() : undefined,
      products: appointment.productReservations?.map((p) =>
        kind.startsWith('salon_')
          ? `${p.name} ×${p.quantity}`
          : p.quantity > 1
            ? `${p.name} × ${p.quantity}`
            : p.name,
      ),
      calendarLink,
      reason: row.payload.reason ?? null,
    });

    if (kind.startsWith('client_')) {
      const email = appointment.customer?.email;
      if (!email) return null;
      const locale = appointment.locale;
      let manageLink: string | undefined;
      let calendarLink: string | undefined;
      if (kind !== 'client_cancelled') {
        // Only token hashes are stored, so a fresh link is created for each email.
        const token = generateToken();
        await this.prisma.appointmentAccessToken.create({
          data: {
            appointmentId: appointment.id,
            tokenHash: hashToken(token),
            expiresAt: manageLinkExpiry(appointment.startAt, appointment.location.timezone),
          },
        });
        manageLink = `${this.config.APP_WEB_URL}/${locale}/m/${token}`;
        // Task 20: the same link as a calendar file (the web server passes /v1 to the API).
        calendarLink = `${this.config.APP_WEB_URL}/v1/public/appointments/${token}/calendar.ics`;
      }
      const { subject, text, actions } =
        change && manageLink
          ? renderVisitChange(
              locale,
              change.before,
              change.after,
              appointment.location.timezone,
              manageLink,
              details(locale, manageLink, calendarLink),
            )
          : renderAppointmentEmail(kind, locale, details(locale, manageLink, calendarLink));
      // The same news on the client app's phones (when the client signed in there).
      const pushType = row.type;
      if (isAppointmentPushType(pushType))
        slot.push = {
          email,
          type: pushType,
          appointmentId: appointment.id,
          locale,
          text: (l) =>
            appointmentPushText(pushType, l, {
              salonName: appointment.location.name,
              serviceName: appointment.service.name,
              startAt: appointment.startAt,
              timeZone: appointment.location.timezone,
            }),
        };
      // From the salon's name; a reply reaches the salon, not the platform (launch task L2).
      return [
        {
          to: email,
          subject,
          text,
          actions,
          lang: locale,
          senderName: appointment.location.name,
          ...(appointment.location.email ? { replyTo: appointment.location.email } : {}),
        },
      ];
    }

    // Salon notifications: owners, managers of this location and the visit's specialist,
    // whatever the specialist's own role is (a manager of another location still works here).
    const specialist = appointment.staff;
    const memberships = await this.prisma.membership.findMany({
      where: {
        ...activeMembership({ organizationId: appointment.location.organizationId }),
        user: { emailVerifiedAt: { not: null } },
        OR: [
          { role: 'owner' },
          { role: 'manager', locations: { some: { locationId: appointment.locationId } } },
          ...(specialist.active &&
          specialist.locationId === appointment.locationId &&
          specialist.userId
            ? [{ userId: specialist.userId }]
            : []),
        ],
      },
      include: { user: true, staffCategory: true },
      orderBy: { role: 'asc' },
    });
    if (memberships.length === 0) return null;
    return memberships.map((membership) => {
      const { user } = membership;
      const showPhone =
        membership.role !== 'staff' || membershipPermissions(membership).viewClientContacts;
      const { subject, text } = renderAppointmentEmail(
        kind,
        user.locale,
        details(user.locale, undefined, undefined, showPhone),
      );
      return { to: user.email, subject, text, lang: user.locale };
    });
  }
}

/** Task 10f: a client's points expire soon (payload: PointsExpiringNotification). */
export const POINTS_EXPIRING = 'loyalty_points_expiring';

export interface PointsExpiringNotification {
  accountId: string;
  points: number;
  expiresAt: string;
  /** The last moment the total covers: several deadlines of one local day are one mail. */
  through?: string;
}

/** Thrown by tests through `afterSend` to simulate the process dying mid-way. */
export class SimulatedCrash extends Error {}
