import { HttpStatus, Logger } from '@nestjs/common';
import { AppException, DeliveryTimeout } from '../common/app-exception';
import { hashToken } from '../common/crypto';
import { SmtpMailService } from '../mail/mail.service';

// A silent gateway must not keep the person waiting for the code.
const CODE_SMS_TIMEOUT_MS = 3000;

const smsUnavailable = (Failure = AppException): AppException =>
  new Failure(
    HttpStatus.SERVICE_UNAVAILABLE,
    'SMS_UNAVAILABLE',
    'Could not send the SMS. Try again or choose email',
  );

export interface SmsMessage {
  /** E.164, e.g. +48600100200. */
  to: string;
  text: string;
}

/**
 * Sends text messages (one-time codes). Implementations: in-memory (tests), log (local
 * development with Mailpit) and disabled (no SMS gateway connected).
 * A real gateway is a paid service and is added only after the owner decides on it.
 */
export abstract class SmsService {
  /** False when no gateway is connected: clients get the code by email only. */
  abstract readonly available: boolean;
  abstract send(message: SmsMessage): Promise<void>;

  get loginAvailable(): boolean {
    return this.available;
  }

  async sendLoginCode(to: string, text: string): Promise<void> {
    if (!this.loginAvailable) throw smsUnavailable();
    await this.sendCode(to, text);
  }

  /** A one-time code: a rejected or silent (DeliveryTimeout) gateway is 503 SMS_UNAVAILABLE. */
  async sendCode(to: string, text: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(smsUnavailable(DeliveryTimeout)), CODE_SMS_TIMEOUT_MS);
    });
    try {
      await Promise.race([this.send({ to, text }), timeout]);
    } catch (error) {
      if (error instanceof DeliveryTimeout) throw error;
      // A gateway error may contain the message body. Never pass it to the server log.
      throw smsUnavailable();
    } finally {
      clearTimeout(timer);
    }
  }
}

/** No gateway: SMS is not offered to clients. */
export class DisabledSmsService extends SmsService {
  readonly available = false;

  async send(): Promise<void> {
    throw new Error('SMS is not available: no SMS gateway is connected');
  }
}

/**
 * Keep the legacy "log" setting for local booking tests. Only the local Mailpit inbox
 * receives the simulated SMS, never a configured external mail provider or the API log.
 * Sign-in still falls back to email.
 */
export class LogSmsService extends SmsService {
  readonly available = true;
  private readonly logger = new Logger('Sms');
  private readonly mailbox = new SmtpMailService('smtp://127.0.0.1:1025', 'sms@localhost');

  override get loginAvailable(): boolean {
    return false;
  }

  async send(message: SmsMessage): Promise<void> {
    await this.mailbox.send({
      to: `${hashToken(message.to)}@sms.invalid`,
      subject: 'Booking SMS',
      text: message.text,
    });
    this.logger.log('Simulated booking SMS sent');
  }
}

/** Tests: messages are kept in memory. `available` can be switched off to test the fallback. */
export class MemorySmsService extends SmsService {
  available = true;
  readonly sent: SmsMessage[] = [];

  async send(message: SmsMessage): Promise<void> {
    if (!this.available) throw new Error('SMS is not available');
    this.sent.push(message);
  }

  /** Test helper: the last message sent to `to`. */
  lastTo(to: string): SmsMessage | undefined {
    return [...this.sent].reverse().find((message) => message.to === to);
  }

  clear(): void {
    this.sent.length = 0;
    this.available = true;
  }
}
