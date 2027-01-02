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
import type { Locale } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ClientPushSender, RECEIPT_CHUNK, type ClientPushMessage } from './client-push.sender';
import type { ClientPushType, PushText } from './client-push.texts';

/** Expo's push token as the app gets it from `getExpoPushTokenAsync`. */
export const EXPO_TOKEN = /^Expo(?:nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/;

const LOCALES = [
  'pl',
  'en',
  'uk',
  'ru',
  'tr',
  'sq',
  'lt',
  'de',
  'fr',
  'es',
  'it',
  'pt',
  'lv',
  'et',
  'cs',
  'sk',
  'nl',
  'ro',
  'bg',
  'hr',
  'sl',
  'da',
  'sv',
  'fi',
  'el',
  'hu',
] as const satisfies readonly Locale[];

export const registerPushDeviceSchema = z.object({
  token: z
    .string()
    .max(256)
    .regex(EXPO_TOKEN, { message: 'must be an Expo push token: ExponentPushToken[…]' }),
  platform: z.enum(['ios', 'android']),
  /** The app's language; push texts use it. Omitted = the language of the visit. */
  locale: z.enum(LOCALES).optional(),
});
export type RegisterPushDeviceInput = z.infer<typeof registerPushDeviceSchema>;

export const unregisterPushDeviceSchema = z.object({ token: z.string().min(1).max(256) });
export type UnregisterPushDeviceInput = z.infer<typeof unregisterPushDeviceSchema>;

/** Phones kept per client; a new one beyond this replaces the one registered longest ago. */
export const MAX_CLIENT_DEVICES = 10;
/** Expo advises reading receipts about 15 minutes after sending; it keeps them for a day. */
const RECEIPT_AFTER_MS = 15 * 60_000;
const RECEIPT_KEPT_MS = 24 * 3_600_000;
const RECEIPTS_EVERY_MS = 15 * 60_000;

/** One push about one visit (or a gift), to every phone of the client with this email. */
export interface ClientPushNotice {
  /** The client's email on the visit: the person signed in with it gets the push. */
  email: string;
  type: ClientPushType;
  /** The visit the app opens; a waiting-list offer has `waitlistEntryId` instead. */
  appointmentId?: string;
  /** Owner 08.12.2026: the waiting-list entry with a held time to confirm. */
  waitlistEntryId?: string;
  /** Owner 02.01.2027: the search that found somebody at last. */
  searchAlertId?: string;
  /** N23: the work whose photo waits for the client's consent. */
  invibWorkId?: string;
  /** The salon of a birthday gift or a "Refer a friend" reward; the app opens "Moje bonusy". */
  organizationId?: string;
  /** Language of the email; a phone with its own app language uses that. */
  locale: Locale;
  text: (locale: Locale) => PushText;
}

/**
 * Task «push клиенту»: push messages to the client app (Expo), next to the client's emails.
 * Best effort — the email is the record: a failure is logged and never holds the email back.
 */
@Injectable()
export class ClientPushService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('ClientPush');
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sender: ClientPushSender,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (!this.sender.enabled) {
      this.logger.log('Client push is off: CLIENT_PUSH_TRANSPORT is not set');
      return;
    }
    if (this.config.OUTBOX_POLL_MS > 0) {
      this.timer = setInterval(() => void this.tick(), RECEIPTS_EVERY_MS);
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
      await this.checkReceipts();
    } catch (error) {
      this.logger.error('Push receipt check failed', safeError(error));
    } finally {
      this.running = false;
    }
  }

  /**
   * Saves this phone for push of the signed-in client. The same phone signed in by someone
   * else moves to them (one row per token). At most MAX_CLIENT_DEVICES per client.
   */
  async register(
    client: { personId: string; sessionId: string },
    input: RegisterPushDeviceInput,
  ): Promise<void> {
    const data = {
      personId: client.personId,
      sessionId: client.sessionId,
      platform: input.platform,
      locale: input.locale ?? null,
      // Registering again counts as the newest phone.
      createdAt: new Date(),
    };
    await this.prisma.$transaction(async (tx) => {
      // Serialize the cap per person and transfers of one token between accounts.
      await tx.$queryRaw`SELECT id FROM person WHERE id = ${client.personId}::uuid FOR NO KEY UPDATE`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.token}, 0))`;
      // Each registration has its own id. Old receipts cascade away and any
      // response already in flight can only affect the previous registration.
      await tx.clientPushDevice.deleteMany({ where: { token: input.token } });
      await tx.clientPushDevice.create({ data: { token: input.token, ...data } });
      const older = await tx.clientPushDevice.findMany({
        where: { personId: client.personId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: MAX_CLIENT_DEVICES,
        select: { id: true },
      });
      if (older.length > 0) {
        await tx.clientPushDevice.deleteMany({
          where: { personId: client.personId, id: { in: older.map((o) => o.id) } },
        });
      }
    });
  }

  /** Stops push on this phone (own phones only; an unknown token is not an error). */
  async unregister(personId: string, input: UnregisterPushDeviceInput): Promise<void> {
    await this.prisma.clientPushDevice.deleteMany({ where: { personId, token: input.token } });
  }

  /** Sends the push to the client's phones. Returns how many phones Expo accepted it for. */
  async notify(notice: ClientPushNotice): Promise<number> {
    if (!this.sender.enabled) return 0;
    try {
      return await this.deliver(notice);
    } catch (error) {
      this.logger.warn(`Push ${notice.type} failed`, safeError(error));
      return 0;
    }
  }

  private async deliver(notice: ClientPushNotice): Promise<number> {
    // An expired session is signed out, also before the hourly cleanup removes it with its phone.
    // The clock is the database's, as in that cleanup.
    const devices = await this.prisma.$queryRaw<
      { id: string; token: string; locale: Locale | null }[]
    >`
      SELECT d.id::text AS id, d.token, d.locale::text AS locale
      FROM client_push_device d
      JOIN person p ON p.id = d.person_id
      JOIN client_session s ON s.id = d.session_id
      WHERE p.email = ${notice.email.toLowerCase()} AND s.expires_at > now()
      ORDER BY d.id`;
    if (devices.length === 0) return 0;
    const texts = new Map<Locale, PushText>();
    const messages: ClientPushMessage[] = devices.map((device) => {
      const locale = device.locale ?? notice.locale;
      let text = texts.get(locale);
      if (!text) {
        text = notice.text(locale);
        texts.set(locale, text);
      }
      return {
        to: device.token,
        title: text.title,
        body: text.body,
        data: {
          type: notice.type,
          ...(notice.appointmentId ? { appointmentId: notice.appointmentId } : {}),
          ...(notice.waitlistEntryId ? { waitlistEntryId: notice.waitlistEntryId } : {}),
          ...(notice.searchAlertId ? { searchAlertId: notice.searchAlertId } : {}),
          ...(notice.invibWorkId ? { invibWorkId: notice.invibWorkId } : {}),
          ...(notice.organizationId ? { organizationId: notice.organizationId } : {}),
        },
      };
    });
    const tickets = await this.sender.send(messages);
    let accepted = 0;
    const gone: string[] = [];
    const reached: string[] = [];
    const receipts: { id: string; deviceId: string }[] = [];
    for (const [index, device] of devices.entries()) {
      const ticket = tickets[index];
      if (!ticket) continue;
      if (ticket.ok) {
        accepted += 1;
        reached.push(device.id);
        if (ticket.id) receipts.push({ id: ticket.id, deviceId: device.id });
      } else if (ticket.deviceGone) {
        gone.push(device.id);
      }
    }
    if (gone.length > 0) {
      await this.prisma.clientPushDevice.deleteMany({ where: { id: { in: gone } } });
    }
    if (reached.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        // Lock only registrations that still exist before linking the tickets.
        const current = await tx.clientPushDevice.updateManyAndReturn({
          where: { id: { in: reached } },
          data: { lastSuccessAt: new Date() },
          select: { id: true },
        });
        const ids = new Set(current.map((d) => d.id));
        const data = receipts.filter((t) => ids.has(t.deviceId));
        if (data.length) await tx.clientPushTicket.createMany({ data, skipDuplicates: true });
      });
    }
    return accepted;
  }

  /**
   * Reads Expo's receipts of pushes sent at least 15 minutes ago: a phone that uninstalled the app
   * (DeviceNotRegistered) is forgotten. Receipts older than a day are gone at Expo: dropped.
   * Returns how many phones were removed.
   */
  async checkReceipts(now = new Date()): Promise<number> {
    await this.prisma.clientPushTicket.deleteMany({
      where: { createdAt: { lt: new Date(now.getTime() - RECEIPT_KEPT_MS) } },
    });
    if (!this.sender.enabled) return 0;
    let removed = 0;
    let after: string | undefined;
    for (;;) {
      const tickets = await this.prisma.clientPushTicket.findMany({
        where: {
          createdAt: { lte: new Date(now.getTime() - RECEIPT_AFTER_MS) },
          ...(after ? { id: { gt: after } } : {}),
        },
        orderBy: { id: 'asc' },
        take: RECEIPT_CHUNK,
        select: { id: true, deviceId: true },
      });
      if (tickets.length === 0) return removed;
      after = tickets[tickets.length - 1]!.id;
      const receipts = await this.sender.receipts(tickets.map((t) => t.id));
      const gone = new Set<string>();
      const done: string[] = [];
      for (const ticket of tickets) {
        const receipt = receipts.get(ticket.id);
        if (!receipt) continue;
        done.push(ticket.id);
        if (!receipt.ok && receipt.deviceGone) gone.add(ticket.deviceId);
      }
      if (gone.size > 0) {
        const result = await this.prisma.clientPushDevice.deleteMany({
          where: { id: { in: [...gone] } },
        });
        removed += result.count;
      }
      if (done.length > 0) {
        await this.prisma.clientPushTicket.deleteMany({ where: { id: { in: done } } });
      }
      if (tickets.length < RECEIPT_CHUNK) return removed;
    }
  }
}
