import { Logger } from '@nestjs/common';

/** One push to one phone (Expo message format, the fields we use). */
export interface ClientPushMessage {
  /** "ExponentPushToken[…]" */
  to: string;
  title: string;
  body: string;
  /**
   * What the app opens on a tap: `{ type, appointmentId }`, or `{ type, waitlistEntryId }` for a
   * waiting-list offer (owner 08.12.2026), or `{ type, organizationId }` for a birthday gift
   * and a "Refer a friend" reward.
   */
  data: {
    type: string;
    appointmentId?: string;
    waitlistEntryId?: string;
    searchAlertId?: string;
    organizationId?: string;
  };
}

/** Expo's answer for one message: accepted (with a receipt id) or refused. */
export type ClientPushTicket =
  { ok: true; id: string | null } | { ok: false; deviceGone: boolean; error: string };

/** A receipt, fetched later: delivered to Apple/Google, or not (and whether the phone is gone). */
export type ClientPushReceipt = { ok: true } | { ok: false; deviceGone: boolean; error: string };

/** Expo accepts at most 100 messages and 1000 receipt ids per request. */
export const SEND_CHUNK = 100;
export const RECEIPT_CHUNK = 1000;
const TIMEOUT_MS = 30_000;
const EXPO_SEND = 'https://exp.host/--/api/v2/push/send';
const EXPO_RECEIPTS = 'https://exp.host/--/api/v2/push/getReceipts';

/**
 * Sends push messages to the client app. Implementations: Expo Push Service (free, HTTPS),
 * log (local development), in-memory (tests) and off (not configured) — like SMS and email.
 */
export abstract class ClientPushSender {
  /** False = push to phones is off; the app still registers, nothing is sent. */
  abstract readonly enabled: boolean;
  /** One ticket per message, in the same order. */
  abstract send(messages: ClientPushMessage[]): Promise<ClientPushTicket[]>;
  /** Receipts that are ready; ids without one yet are missing from the map. */
  abstract receipts(ids: string[]): Promise<Map<string, ClientPushReceipt>>;
}

interface ExpoTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

function refused(item: { message?: string; details?: { error?: string } }) {
  const error = item.details?.error ?? 'error';
  return {
    ok: false as const,
    deviceGone: error === 'DeviceNotRegistered',
    error: `${error}${item.message ? `: ${item.message}` : ''}`.slice(0, 300),
  };
}

/** Expo Push Service over HTTPS (fetch, no SDK). No account or key is needed. */
export class ExpoClientPushSender extends ClientPushSender {
  readonly enabled = true;
  private readonly logger = new Logger('ClientPush');

  constructor(private readonly accessToken?: string) {
    super();
  }

  private async post(url: string, body: unknown): Promise<unknown> {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        ...(this.accessToken ? { authorization: `Bearer ${this.accessToken}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      // Never log the body: it may quote device tokens.
      this.logger.warn(`Expo push answered ${response.status}`);
      throw new Error(`expo push: ${response.status}`);
    }
    return response.json();
  }

  async send(messages: ClientPushMessage[]): Promise<ClientPushTicket[]> {
    const tickets: ClientPushTicket[] = [];
    for (let i = 0; i < messages.length; i += SEND_CHUNK) {
      const chunk = messages.slice(i, i + SEND_CHUNK).map((m) => ({
        ...m,
        sound: 'default',
        priority: 'high',
        channelId: 'default',
      }));
      const answer = (await this.post(EXPO_SEND, chunk)) as { data?: ExpoTicket[] };
      const data = Array.isArray(answer.data) ? answer.data : [];
      for (const [index] of chunk.entries()) {
        const item = data[index];
        if (!item) tickets.push({ ok: false, deviceGone: false, error: 'no ticket' });
        else if (item.status === 'ok') tickets.push({ ok: true, id: item.id ?? null });
        else tickets.push(refused(item));
      }
    }
    return tickets;
  }

  async receipts(ids: string[]): Promise<Map<string, ClientPushReceipt>> {
    const result = new Map<string, ClientPushReceipt>();
    for (let i = 0; i < ids.length; i += RECEIPT_CHUNK) {
      const chunk = ids.slice(i, i + RECEIPT_CHUNK);
      let answer: { data?: Record<string, ExpoTicket | null> } | null;
      try {
        answer = (await this.post(EXPO_RECEIPTS, { ids: chunk })) as typeof answer;
      } catch {
        // Missing receipts stay pending until the next poll (at most 24 hours).
        this.logger.warn('Expo receipt batch unavailable');
        continue;
      }
      for (const id of chunk) {
        const item = answer?.data?.[id];
        if (item?.status !== 'ok' && item?.status !== 'error') continue;
        result.set(id, item.status === 'ok' ? { ok: true } : refused(item));
      }
    }
    return result;
  }
}

/** Not configured: nothing is sent (clients still get every email). */
export class DisabledClientPushSender extends ClientPushSender {
  readonly enabled = false;

  async send(messages: ClientPushMessage[]): Promise<ClientPushTicket[]> {
    return messages.map(() => ({ ok: false, deviceGone: false, error: 'push is off' }));
  }

  async receipts(): Promise<Map<string, ClientPushReceipt>> {
    return new Map();
  }
}

/** Local development: log only the number of messages, never their contents or destinations. */
export class LogClientPushSender extends ClientPushSender {
  readonly enabled = true;
  private readonly logger = new Logger('ClientPush');

  async send(messages: ClientPushMessage[]): Promise<ClientPushTicket[]> {
    this.logger.log(`Simulated ${messages.length} push message(s)`);
    return messages.map(() => ({ ok: true, id: null }));
  }

  async receipts(): Promise<Map<string, ClientPushReceipt>> {
    return new Map();
  }
}

/** Tests: kept in memory; tokens can be made "gone" at send time or in the receipt. */
export class MemoryClientPushSender extends ClientPushSender {
  readonly enabled = true;
  readonly sent: ClientPushMessage[] = [];
  /** Refused at once with DeviceNotRegistered. */
  readonly goneNow = new Set<string>();
  /** Accepted, but the receipt says DeviceNotRegistered. */
  readonly goneLater = new Set<string>();
  /** Expo itself fails (network, 5xx). */
  failing = false;
  private next = 0;
  private readonly tickets = new Map<string, string>();

  async send(messages: ClientPushMessage[]): Promise<ClientPushTicket[]> {
    if (this.failing) throw new Error('expo push: 503');
    return messages.map((m) => {
      if (this.goneNow.has(m.to)) {
        return { ok: false, deviceGone: true, error: 'DeviceNotRegistered' };
      }
      this.sent.push(m);
      const id = `ticket-${(this.next += 1)}`;
      this.tickets.set(id, m.to);
      return { ok: true, id };
    });
  }

  async receipts(ids: string[]): Promise<Map<string, ClientPushReceipt>> {
    const result = new Map<string, ClientPushReceipt>();
    for (const id of ids) {
      const token = this.tickets.get(id);
      if (token === undefined) continue;
      result.set(
        id,
        this.goneLater.has(token)
          ? { ok: false, deviceGone: true, error: 'DeviceNotRegistered' }
          : { ok: true },
      );
    }
    return result;
  }

  /** Messages sent to `token`. */
  to(token: string): ClientPushMessage[] {
    return this.sent.filter((m) => m.to === token);
  }

  clear(): void {
    this.sent.length = 0;
    this.goneNow.clear();
    this.goneLater.clear();
    this.failing = false;
    this.tickets.clear();
  }
}
