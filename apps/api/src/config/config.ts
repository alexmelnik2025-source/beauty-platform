import { existsSync } from 'node:fs';
import { z } from 'zod';
import { parseMailbox } from '../mail/compose';

export const APP_CONFIG = Symbol('APP_CONFIG');

const postgresUrl = z.string().refine((value) => {
  // "user:password@/db?host=/cloudsql/…": a socket or a host named only in the query.
  const socket = /^postgres(?:ql)?:\/\/[^/?#]*@\//.test(value);
  const url = parseUrl(socket ? value.replace('@/', '@host-in-query/') : value);
  return (
    /^postgres(?:ql)?:\/\//.test(value) &&
    !!url &&
    ((!!url.hostname && !socket) || !!url.searchParams.get('host'))
  );
}, 'must be a PostgreSQL connection URL with a host');

const webUrl = z.url({ protocol: /^https?$/ });
const secret = z
  .string()
  .refine(
    (value) => value.trim().length >= 32,
    'must be at least 32 characters excluding outer whitespace',
  );
const optionalToken = z.string().regex(/^\S*$/, 'must not contain whitespace').optional();
const nonNegativeSetting = (max: number) =>
  z
    .string()
    .trim()
    .min(1, 'must not be empty: set 0 to switch it off')
    .pipe(z.coerce.number<string>().int().min(0).max(max));
const mailbox = z.email({ pattern: z.regexes.html5Email });
const originUrl = webUrl
  .refine(
    (value) => /^https?:\/\/[^/?#@\\]+$/i.test(value),
    'must be an origin without credentials, path, query or fragment',
  )
  .transform((value) => new URL(value).origin);

function vapidKey(bytes: number) {
  return z
    .string()
    .refine(
      (key) => !key || (/^[\w-]+$/.test(key) && Buffer.from(key, 'base64url').length === bytes),
      'invalid base64url key length',
    )
    .optional();
}

const configSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    /**
     * Number of proxies in front of the API whose X-Forwarded-For can be trusted
     * (the web server passes /v1 on, so 1 behind it). 0 = use the direct address.
     * Rate limits per IP depend on this.
     */
    TRUST_PROXY: nonNegativeSetting(5).default(0),
    DATABASE_URL: postgresUrl,
    /**
     * HMAC key for access tokens. Generate: openssl rand -base64 48. Changing it also makes the
     * salons forget the bans on online booking of clients who deleted their accounts.
     */
    JWT_ACCESS_SECRET: secret,
    /** Base URL of the owner web app; used in links inside emails. */
    APP_WEB_URL: webUrl
      .refine((value) => !/[?#]/.test(value), 'must be a base URL without query or fragment')
      .default('http://localhost:3000'),
    /**
     * smtp = SMTP server (Mailpit locally); resend = Resend HTTP API (refuses duplicates by
     * idempotency key); memory = kept in memory, for tests.
     */
    MAIL_TRANSPORT: z.enum(['smtp', 'resend', 'memory']).default('smtp'),
    RESEND_API_KEY: optionalToken,
    RESEND_API_URL: webUrl.default('https://api.resend.com'),
    SMTP_URL: z
      .string()
      .refine(
        (value) => /^smtps?:\/\//.test(value) && !!parseUrl(value)?.hostname,
        'must be an smtp:// or smtps:// address with a host',
      )
      .default('smtp://127.0.0.1:1025'),
    MAIL_FROM: z
      .string()
      .refine(
        (value) => mailbox.safeParse(parseMailbox(value).address).success,
        'invalid sender address',
      )
      .default('VIBNI <no-reply@localhost>'),
    /** How often the email queue is checked, ms. 0 = background worker off (tests drain it by hand). */
    OUTBOX_POLL_MS: nonNegativeSetting(600_000).default(2000),
    /** Emails of platform administrators (comma-separated): email queue page and alerts. */
    PLATFORM_ADMIN_EMAILS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((email) => email.trim().toLowerCase())
          .filter(Boolean),
      )
      .pipe(z.array(mailbox)),
    /** Alert when a due email has waited longer than this, minutes. */
    OUTBOX_ALERT_AFTER_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
    /**
     * Push messages to installed apps and browsers. webpush = real Web Push (needs the VAPID
     * keys below, otherwise push is off); memory = kept in memory, for tests.
     */
    PUSH_TRANSPORT: z.enum(['webpush', 'memory']).default('webpush'),
    /** VAPID key pair (base64url). Generate: node scripts/vapid-keys.mjs */
    VAPID_PUBLIC_KEY: vapidKey(65),
    VAPID_PRIVATE_KEY: vapidKey(32),
    /** Contact for push services: mailto: or https: address of the platform. */
    VAPID_SUBJECT: z.preprocess(
      // "VAPID_SUBJECT=" left empty next to the empty keys: not set.
      (value) => (value === '' ? undefined : value),
      z
        .string()
        .refine(
          (value) =>
            value.startsWith('mailto:')
              ? mailbox.safeParse(value.slice(7)).success
              : parseUrl(value)?.protocol === 'https:',
          'must be a mailto: or https: address',
        )
        .default('mailto:admin@localhost'),
    ),
    /**
     * One-time codes by SMS. none = no SMS gateway, clients get codes by email only;
     * log = local booking codes in Mailpit; memory = tests.
     * A real (paid) Polish SMS gateway is connected only after the owner decides.
     */
    SMS_TRANSPORT: z.enum(['none', 'log', 'memory']).default('none'),
    /**
     * Push messages to the client app on phones (visit confirmed, reminders, changes, "what we
     * styled you with"). expo = Expo Push Service (free, https://exp.host — no account needed);
     * none = off (clients still get every email); log = message count only; memory = tests.
     */
    CLIENT_PUSH_TRANSPORT: z.enum(['none', 'expo', 'log', 'memory']).default('none'),
    /**
     * Optional: only when "Enhanced push security" is switched on for the project at expo.dev.
     * Never commit a real value.
     */
    EXPO_ACCESS_TOKEN: optionalToken,
    /**
     * Task Q4: key that encrypts the sellers' tokens of their own systems (Base). Generate:
     * openssl rand -base64 48. Unset = derived from JWT_ACCESS_SECRET (changing that secret then
     * means the sellers connect Base again).
     */
    INTEGRATIONS_SECRET: z.preprocess(
      (value) => (value === '' ? undefined : value),
      secret.optional(),
    ),
    BASE_STOCK_WRITE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    /** Task Q4: the Base (BaseLinker) API address; changed only for a local stand-in. */
    BASE_API_URL: webUrl.default('https://api.baselinker.com/connector.php'),
    /**
     * Other sites (origins) whose pages may call the API from the browser, comma-separated,
     * e.g. https://app.example.com. Empty = only the platform's own web app (same address, no
     * CORS). In development any origin is allowed (phone apps in the browser, a Mac's LAN IP).
     */
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim().replace(/\/+$/, ''))
          .filter(Boolean),
      )
      .pipe(z.array(originUrl)),
  })
  .superRefine((config, ctx) => {
    if (config.NODE_ENV === 'production' && config.MAIL_TRANSPORT === 'memory') {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_TRANSPORT'],
        message: 'memory is not allowed in production',
      });
    }
    if (config.NODE_ENV === 'production' && config.PUSH_TRANSPORT === 'memory') {
      ctx.addIssue({
        code: 'custom',
        path: ['PUSH_TRANSPORT'],
        message: 'memory is not allowed in production',
      });
    }
    if (
      config.NODE_ENV === 'production' &&
      (config.CLIENT_PUSH_TRANSPORT === 'memory' || config.CLIENT_PUSH_TRANSPORT === 'log')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['CLIENT_PUSH_TRANSPORT'],
        message: `${config.CLIENT_PUSH_TRANSPORT} is not allowed in production`,
      });
    }
    if (config.NODE_ENV === 'production' && config.SMS_TRANSPORT !== 'none') {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_TRANSPORT'],
        message: `${config.SMS_TRANSPORT} is not allowed in production`,
      });
    }
    // Launch task L2: links in emails must open for clients, and mail must come from a real domain.
    if (config.NODE_ENV === 'production') {
      const web = parseUrl(config.APP_WEB_URL);
      if (!web || web.protocol !== 'https:' || isLocalHost(web.hostname)) {
        ctx.addIssue({
          code: 'custom',
          path: ['APP_WEB_URL'],
          message: 'must be the public https:// address in production (links in emails use it)',
        });
      }
      const from = parseMailbox(config.MAIL_FROM).address;
      const domain = from.split('@')[1] ?? '';
      if (!from.includes('@') || isLocalHost(domain)) {
        ctx.addIssue({
          code: 'custom',
          path: ['MAIL_FROM'],
          message:
            'must be an address on your domain in production, e.g. Salon <rezerwacje@example.pl>',
        });
      }
    }
    if (Boolean(config.VAPID_PUBLIC_KEY) !== Boolean(config.VAPID_PRIVATE_KEY)) {
      ctx.addIssue({
        code: 'custom',
        path: ['VAPID_PRIVATE_KEY'],
        message: 'VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are set together',
      });
    }
    if (config.MAIL_TRANSPORT === 'resend' && !config.RESEND_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['RESEND_API_KEY'],
        message: 'required when MAIL_TRANSPORT=resend',
      });
    }
  })
  .transform((config) =>
    config.NODE_ENV === 'development'
      ? { ...config, DATABASE_URL: preferIpv4Loopback(config.DATABASE_URL) }
      : config,
  );

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isLocalHost(hostname: string): boolean {
  const host = hostname
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^\[|\]$/g, '');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    host === '0.0.0.0' ||
    /^127\./.test(host)
  );
}

/**
 * Local development: "localhost" may resolve to IPv6 (::1) first — on a Mac every new
 * database connection then waits before falling back to 127.0.0.1, where Docker publishes
 * PostgreSQL (docker-compose.yml). Owner's test 03.11.2026: signed-in requests took 2–10 s.
 */
export function preferIpv4Loopback(url: string): string {
  return url.replace(
    /^(postgres(?:ql)?:\/\/(?:[^@/]*@)?)localhost(?=[:/?]|$)/,
    (_, prefix: string) => `${prefix}127.0.0.1`,
  );
}

export type AppConfig = z.infer<typeof configSchema>;

/** Only fixed labels may reach the startup log. An absent dedicated key still allows integrations. */
export function deliveryStatus(config: AppConfig): string {
  const client = config.CLIENT_PUSH_TRANSPORT === 'none' ? 'off' : 'on';
  const web = config.PUSH_TRANSPORT === 'memory' || config.VAPID_PUBLIC_KEY ? 'on' : 'off';
  const key = config.INTEGRATIONS_SECRET ? 'dedicated' : 'JWT_ACCESS_SECRET fallback';
  const alerts = config.PLATFORM_ADMIN_EMAILS.length && config.OUTBOX_POLL_MS ? 'on' : 'off';
  return `Client push: ${client} | Web Push: ${web} | Outbox admin alerts: ${alerts} | INTEGRATIONS_SECRET: ${key}`;
}

export class ConfigError extends Error {}

/**
 * Validates environment variables. Fails fast with the names of invalid
 * variables (never their values, which may be secrets).
 */
export function parseConfig(env: Record<string, string | undefined>): AppConfig {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new ConfigError(`Invalid environment configuration — ${problems}`);
  }
  return result.data;
}

/** Loads .env (if present) without overriding variables already set, then validates. */
export function loadConfig(): AppConfig {
  if (existsSync('.env')) {
    process.loadEnvFile('.env');
  }
  return parseConfig(process.env);
}
