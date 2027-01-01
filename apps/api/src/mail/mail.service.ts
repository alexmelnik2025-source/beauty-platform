import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { parseConnectionUrl } from 'nodemailer/lib/shared';
import { AppException, DeliveryTimeout } from '../common/app-exception';
import { senderMailbox, textToHtml, type MailItem } from './compose';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Shown as the sender instead of the platform's name, e.g. the salon ("Berber Moda"). */
  senderName?: string;
  actions?: { label: string; url: string }[];
  /** Lines of the text shown as a list with pictures in the HTML version (visit summary). */
  items?: MailItem[];
  /** Where the client's reply goes, e.g. the salon's own email. */
  replyTo?: string;
  /** Language of the email (the HTML version's lang attribute). */
  lang?: string;
}

/** What actually leaves: From with the salon's name, Reply-To, plain text and HTML. */
export interface OutgoingMail {
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
}

export function outgoing(message: MailMessage, mailFrom: string, webOrigin?: string): OutgoingMail {
  return {
    from: senderMailbox(mailFrom, message.senderName),
    to: message.to,
    ...(message.replyTo ? { replyTo: message.replyTo } : {}),
    subject: message.subject.replace(/[\r\n]+/g, ' '),
    text: message.text,
    html: textToHtml(message.text, message.lang, message.actions, message.items, webOrigin),
  };
}

export interface SendOptions {
  /**
   * Same key = same email. A provider that supports idempotency keys (Resend) sends
   * it at most once within its window, so a retry after a crash is not a duplicate.
   */
  idempotencyKey?: string;
}

/** The person waits for the code on the screen. The code of a slower letter still works. */
const CODE_TIMEOUT_MS = 10_000;

/** The provider gave no answer in time: the letter may still arrive. */
export class MailTimeoutError extends Error {}

/** Sends transactional email. Implementations: SMTP (Mailpit locally), Resend API, in-memory (tests). */
export abstract class MailService {
  abstract send(message: MailMessage, options?: SendOptions): Promise<void>;

  // SMTP socket timeouts measure inactivity, not total time spent sending.
  async sendWithDeadline(
    message: MailMessage,
    options?: SendOptions,
    timeoutMs = SEND_TIMEOUT_MS,
  ): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new MailTimeoutError('Email send timed out')), timeoutMs);
      timer.unref();
    });
    try {
      await Promise.race([this.send(message, options), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** A one-time code: a rejected or silent (DeliveryTimeout) provider is 503 EMAIL_UNAVAILABLE. */
  async sendCode(message: MailMessage): Promise<void> {
    try {
      await this.sendWithDeadline(message, undefined, CODE_TIMEOUT_MS);
    } catch (error) {
      const Failure = error instanceof MailTimeoutError ? DeliveryTimeout : AppException;
      throw new Failure(
        HttpStatus.SERVICE_UNAVAILABLE,
        'EMAIL_UNAVAILABLE',
        'Could not send the email. Try again',
      );
    }
  }
}

/** No send may hang longer than this; the email queue locks a row for 5 minutes. */
export const SEND_TIMEOUT_MS = 60_000;

/** Removes email addresses from text that is stored or logged (provider error messages). */
export function maskEmails(text: string): string {
  return text.replace(/[^\s<>"'@,;:]+@[^\s<>"'@,;:]+/g, '***@***');
}

export class SmtpMailService extends MailService {
  private readonly logger = new Logger('Mail');
  private readonly transporter: Transporter;
  private readonly deliveries = new Map<string, Promise<void>>();

  constructor(
    smtpUrl: string,
    private readonly from: string,
    private readonly webOrigin?: string,
  ) {
    super();
    // The second argument to createTransport supplies message defaults, not socket options.
    this.transporter = nodemailer.createTransport({
      connectionTimeout: 30_000,
      greetingTimeout: 30_000,
      socketTimeout: SEND_TIMEOUT_MS,
      ...parseConnectionUrl(smtpUrl),
    });
  }

  async send(message: MailMessage, options: SendOptions = {}): Promise<void> {
    const key = options.idempotencyKey;
    if (!key) return this.deliver(message, options);

    // A queue timeout does not cancel SMTP. Join the original send on retry,
    // even if its acknowledgement arrived after the worker stopped waiting.
    // Across processes this still requires a relay that honours the key.
    const existing = this.deliveries.get(key);
    if (existing) return existing;

    const started = Date.now();
    const delivery = this.deliver(message, options);
    this.deliveries.set(key, delivery);
    const forget = () => {
      if (this.deliveries.get(key) === delivery) this.deliveries.delete(key);
    };
    // Bound a stuck send and cover the longest retry delay (8 minutes).
    const expiry = setTimeout(forget, 10 * 60_000);
    expiry.unref();
    let acknowledgedLate = false;
    try {
      await delivery;
      acknowledgedLate = Date.now() - started >= SEND_TIMEOUT_MS;
    } finally {
      if (!acknowledgedLate) {
        clearTimeout(expiry);
        forget();
      }
    }
  }

  private async deliver(message: MailMessage, options: SendOptions): Promise<void> {
    await this.transporter.sendMail({
      ...outgoing(message, this.from, this.webOrigin),
      ...(options.idempotencyKey
        ? {
            messageId: `<${options.idempotencyKey}@beauty-platform>`,
            // Honoured by Resend's SMTP relay; other servers ignore unknown headers.
            headers: { 'Resend-Idempotency-Key': options.idempotencyKey },
          }
        : {}),
    });
    // Log the type of mail, never its content (it may contain codes or links).
    this.logger.log('Email sent');
  }
}

/** Error that is worth retrying later (the provider is busy with the same key, rate limit, 5xx). */
export class MailRetryableError extends Error {}

/**
 * Resend HTTP API. The `Idempotency-Key` header makes Resend send an email with a
 * given key at most once in 24 hours: a repeat returns the first response.
 * https://resend.com/docs/dashboard/emails/idempotency-keys
 */
export class ResendMailService extends MailService {
  private readonly logger = new Logger('Mail');

  constructor(
    private readonly apiUrl: string,
    private readonly apiKey: string,
    private readonly from: string,
    private readonly webOrigin?: string,
  ) {
    super();
  }

  async send(message: MailMessage, options: SendOptions = {}): Promise<void> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      'Content-Type': 'application/json',
    };
    if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey.slice(0, 256);
    const response = await fetch(`${this.apiUrl.replace(/\/+$/, '')}/emails`, {
      method: 'POST',
      headers,
      body: JSON.stringify(resendBody(outgoing(message, this.from, this.webOrigin))),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (response.ok) {
      this.logger.log('Email sent');
      return;
    }
    let name = '';
    try {
      const body = (await response.json()) as { name?: unknown };
      name = typeof body.name === 'string' ? body.name : '';
    } catch {
      // not JSON
    }
    const text = `Resend answered ${response.status}${name ? ` ${name}` : ''}`;
    // Same key still being processed, rate limit, provider trouble: try again later.
    if (
      response.status === 429 ||
      response.status >= 500 ||
      name === 'concurrent_idempotent_requests'
    ) {
      throw new MailRetryableError(text);
    }
    throw new Error(text);
  }
}

function resendBody(mail: OutgoingMail) {
  return {
    from: mail.from,
    to: [mail.to],
    ...(mail.replyTo ? { reply_to: mail.replyTo } : {}),
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
  };
}

/** In-memory "provider" for tests: deduplicates by idempotency key like a real provider would. */
@Injectable()
export class MemoryMailService extends MailService {
  readonly sent: (MailMessage & { outgoing: OutgoingMail })[] = [];
  /** MAIL_FROM of the test app, so tests see the same From header as SMTP would send. */
  mailFrom = 'Beauty Platform <no-reply@localhost>';
  webOrigin?: string;
  private readonly keys = new Set<string>();
  private failures = 0;
  private failureMessage = 'Simulated provider outage';

  async send(message: MailMessage, options: SendOptions = {}): Promise<void> {
    if (this.failures > 0) {
      this.failures -= 1;
      throw new Error(this.failureMessage);
    }
    if (options.idempotencyKey) {
      if (this.keys.has(options.idempotencyKey)) return;
      this.keys.add(options.idempotencyKey);
    }
    this.sent.push({ ...message, outgoing: outgoing(message, this.mailFrom, this.webOrigin) });
  }

  /** Test helper: the next `count` sends fail (with `message`, if given). */
  failNext(count: number, message = 'Simulated provider outage'): void {
    this.failures = count;
    this.failureMessage = message;
  }

  /** Test helper: the last message sent to `to`. */
  lastTo(to: string): (MailMessage & { outgoing: OutgoingMail }) | undefined {
    return [...this.sent].reverse().find((message) => message.to === to);
  }

  allTo(to: string): (MailMessage & { outgoing: OutgoingMail })[] {
    return this.sent.filter((message) => message.to === to);
  }

  clear(): void {
    this.sent.length = 0;
    this.keys.clear();
    this.failures = 0;
  }
}
