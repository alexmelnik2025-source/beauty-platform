import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { ConfigError, deliveryStatus, parseConfig, preferIpv4Loopback } from '../src/config/config';

const valid = {
  DATABASE_URL: 'postgresql://user:secret-password@localhost:5432/db',
  JWT_ACCESS_SECRET: 'a-test-secret-that-is-long-enough-0123',
};

describe('parseConfig', () => {
  it('applies defaults', () => {
    expect(parseConfig(valid)).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4000,
      MAIL_TRANSPORT: 'smtp',
    });
  });

  it('requires a long enough token signing secret', () => {
    expect(() => parseConfig({ ...valid, JWT_ACCESS_SECRET: 'short' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
  });

  it('refuses in-memory email in production', () => {
    expect(() =>
      parseConfig({ ...valid, NODE_ENV: 'production', MAIL_TRANSPORT: 'memory' }),
    ).toThrow(/MAIL_TRANSPORT/);
  });

  it('SMS: off by default; the log and memory transports are refused in production', () => {
    expect(parseConfig(valid).SMS_TRANSPORT).toBe('none');
    expect(() => parseConfig({ ...valid, NODE_ENV: 'production', SMS_TRANSPORT: 'log' })).toThrow(
      /SMS_TRANSPORT/,
    );
    expect(() =>
      parseConfig({ ...valid, NODE_ENV: 'production', SMS_TRANSPORT: 'memory' }),
    ).toThrow(/SMS_TRANSPORT/);
    expect(parseConfig({ ...valid, SMS_TRANSPORT: 'log' }).SMS_TRANSPORT).toBe('log');
  });

  it('rejects a missing DATABASE_URL', () => {
    expect(() => parseConfig({ JWT_ACCESS_SECRET: valid.JWT_ACCESS_SECRET })).toThrow(ConfigError);
    expect(() => parseConfig({ JWT_ACCESS_SECRET: valid.JWT_ACCESS_SECRET })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('rejects a non-PostgreSQL URL', () => {
    expect(() => parseConfig({ ...valid, DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('rejects an invalid port', () => {
    expect(() => parseConfig({ ...valid, PORT: '99999' })).toThrow(/PORT/);
  });

  it('never includes secret values in the error message', () => {
    try {
      parseConfig({ ...valid, PORT: 'not-a-number', NODE_ENV: 'staging' });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).not.toContain('secret-password');
    }
  });
});

describe('database address in local development', () => {
  it('uses 127.0.0.1 instead of localhost (no slow IPv6 attempt per connection)', () => {
    expect(parseConfig(valid).DATABASE_URL).toBe(
      'postgresql://user:secret-password@127.0.0.1:5432/db',
    );
  });

  it('leaves the address alone outside development and for other hosts', () => {
    expect(parseConfig({ ...valid, NODE_ENV: 'test' }).DATABASE_URL).toBe(valid.DATABASE_URL);
    expect(preferIpv4Loopback('postgresql://u:p@db.localhost.example:5432/db')).toBe(
      'postgresql://u:p@db.localhost.example:5432/db',
    );
    expect(preferIpv4Loopback('postgres://localhost/db')).toBe('postgres://127.0.0.1/db');
    expect(preferIpv4Loopback('postgresql://localhost-db:5432/db')).toBe(
      'postgresql://localhost-db:5432/db',
    );
  });
});

describe('startup settings', () => {
  const production = {
    ...valid,
    NODE_ENV: 'production',
    APP_WEB_URL: 'https://salon.example.com',
    MAIL_FROM: 'Salon <info@example.com>',
  };

  it('reports the active delivery channels and key source without logging values', () => {
    expect(deliveryStatus(parseConfig(production))).toBe(
      'Client push: off | Web Push: off | Outbox admin alerts: off | INTEGRATIONS_SECRET: JWT_ACCESS_SECRET fallback',
    );
    const enabled = parseConfig({
      ...production,
      CLIENT_PUSH_TRANSPORT: 'expo',
      VAPID_PUBLIC_KEY: Buffer.alloc(65, 1).toString('base64url'),
      VAPID_PRIVATE_KEY: Buffer.alloc(32, 2).toString('base64url'),
      PLATFORM_ADMIN_EMAILS: 'admin@example.com',
      INTEGRATIONS_SECRET: 'x'.repeat(32),
    });
    expect(deliveryStatus(enabled)).toBe(
      'Client push: on | Web Push: on | Outbox admin alerts: on | INTEGRATIONS_SECRET: dedicated',
    );
  });

  it.each(['JWT_ACCESS_SECRET', 'INTEGRATIONS_SECRET'])(
    'rejects padding in place of a long %s',
    (key) => {
      expect(() => parseConfig({ ...production, [key]: ' '.repeat(32) })).toThrow(key);
      expect(() => parseConfig({ ...production, [key]: 'short'.padEnd(32) })).toThrow(key);
    },
  );

  it.each(['TRUST_PROXY', 'OUTBOX_POLL_MS'])('requires an explicit zero to disable %s', (key) => {
    for (const value of ['', ' ', 'true', 'yes']) {
      expect(() => parseConfig({ ...production, [key]: value })).toThrow(key);
    }
    for (const value of ['0', '1']) {
      expect(parseConfig({ ...production, [key]: value })).toMatchObject({ [key]: Number(value) });
    }
  });

  it.each([
    ['CORS_ORIGINS', 'https://example.com/path'],
    ['CORS_ORIGINS', 'https://user@example.com'],
    ['VAPID_SUBJECT', 'wrong://'],
    ['EXPO_ACCESS_TOKEN', ' '],
    ['MAIL_FROM', 'info@bad domain'],
    ['APP_WEB_URL', 'https://example.com?wrong'],
    ['DATABASE_URL', 'postgresql://'],
    ['DATABASE_URL', 'postgres://localhost:bad/db'],
    ['SMTP_URL', 'https://mail.example.com'],
    ['SMTP_URL', 'smtp://'],
    ['APP_WEB_URL', 'https://localhost.'],
    ['RESEND_API_URL', 'mailto:info@example.com'],
    ['BASE_API_URL', 'file:///local'],
    ['MAIL_FROM', 'Salon <info@>'],
    ['PLATFORM_ADMIN_EMAILS', 'info@example.com,yes'],
  ])('refuses %s set to %s', (key, value) => {
    expect(() => parseConfig({ ...production, [key]: value })).toThrow(key);
  });

  it('requires a nonblank key for Resend', () => {
    expect(() =>
      parseConfig({ ...production, MAIL_TRANSPORT: 'resend', RESEND_API_KEY: ' ' }),
    ).toThrow('RESEND_API_KEY');
  });
});

it('rejects unusable Web Push keys together', () => {
  expect(() => parseConfig({ ...valid, VAPID_PUBLIC_KEY: 'yes', VAPID_PRIVATE_KEY: '1' })).toThrow(
    'VAPID_PUBLIC_KEY',
  );
});

describe('setups that exist today still start', () => {
  const read = (path: string) => readFileSync(join(process.cwd(), '../..', path), 'utf8');

  it('apps/api/.env.example (a developer machine)', () => {
    expect(parseConfig(parseEnv(read('apps/api/.env.example')))).toMatchObject({
      NODE_ENV: 'development',
      TRUST_PROXY: 1,
    });
  });

  it('a developer machine whose links point to its address in the local network', () => {
    const env = parseEnv(read('apps/api/.env.example'));
    for (const host of ['192.168.1.20', '10.0.0.5', 'localhost', '127.0.0.1', '[::1]']) {
      const web = `http://${host}:3000`;
      const origins = `http://${host}:8081,http://${host}:8082/`;
      const config = parseConfig({ ...env, APP_WEB_URL: web, CORS_ORIGINS: origins });
      expect(config).toMatchObject({
        APP_WEB_URL: web,
        CORS_ORIGINS: [`http://${host}:8081`, `http://${host}:8082`],
      });
    }
  });

  it('compose.production.yml with the .env made from .env.example', () => {
    const env = parseEnv(read('.env.example'));
    const api = read('compose.production.yml')
      .split(/^ {2}api:$/m)[1]!
      .split(/^ {4}depends_on:/m)[0]!;
    const settings = Object.fromEntries(
      [...api.matchAll(/^ {6}([A-Z_]+): (.*)$/gm)].map(([, key, value]) => [
        key,
        value!
          .replace(/^'(.*)'$/, '$1')
          .replace(
            /\$\{([A-Z_]+)(?::([-?])([^}]*))?\}/g,
            (_, name: string, sign?: string, other?: string) =>
              env[name] || (sign === '-' ? other! : ''),
          ),
      ]),
    );
    expect(Object.keys(settings)).toContain('JWT_ACCESS_SECRET');
    for (const name of [
      'CLIENT_PUSH_TRANSPORT',
      'VAPID_PUBLIC_KEY',
      'VAPID_PRIVATE_KEY',
      'VAPID_SUBJECT',
      'INTEGRATIONS_SECRET',
    ]) {
      expect(api).toContain(name + ': ${' + name + ':-');
    }
    expect(parseConfig(settings)).toMatchObject({ NODE_ENV: 'production', TRUST_PROXY: 1 });
    // The defaults of the file itself, when .env leaves the optional lines out.
    expect(
      parseConfig({
        ...settings,
        MAIL_FROM: 'Beauty Platform <no-reply@example.invalid>',
        PLATFORM_ADMIN_EMAILS: '',
        CORS_ORIGINS: '',
      }),
    ).toMatchObject({ CORS_ORIGINS: [] });
  });

  it('the tests and the browser tests in GitHub Actions', () => {
    const jobs = read('.github/workflows/ci.yml')
      .split(/^ {4}env:$/m)
      .slice(1)
      .map((job) => job.split(/^$/m)[0]!)
      .filter((job) => job.includes('DATABASE_URL'));
    expect(jobs).toHaveLength(2);
    for (const job of jobs) {
      const env = Object.fromEntries(
        [...job.matchAll(/^ {6}([A-Z_]+): (.*)$/gm)].map(([, key, value]) => [
          key,
          value!.replace(/^'(.*)'$/, '$1'),
        ]),
      );
      expect(parseConfig(env).MAIL_TRANSPORT).toBe(env.MAIL_TRANSPORT);
    }
  });

  it('a database reached through a socket, with the host in the query', () => {
    for (const url of [
      'postgresql://beauty:secret@/beauty?host=/cloudsql/project:eu:db',
      'postgresql:///beauty?host=/var/run/postgresql',
    ]) {
      expect(parseConfig({ ...valid, DATABASE_URL: url }).DATABASE_URL).toBe(url);
    }
    expect(() => parseConfig({ ...valid, DATABASE_URL: 'postgresql://beauty:x@/beauty' })).toThrow(
      'DATABASE_URL',
    );
  });

  it('an empty VAPID_SUBJECT next to empty keys is not set', () => {
    const env = { ...valid, VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: '' };
    expect(parseConfig(env).VAPID_SUBJECT).toBe('mailto:admin@localhost');
  });
});

it('a refusal names every setting and the reason, never a value', () => {
  const secret = 'S3cretValue';
  const wrong = {
    DATABASE_URL: `postgresql://beauty:${secret}@localhost:bad/db`,
    JWT_ACCESS_SECRET: secret,
    INTEGRATIONS_SECRET: secret,
    RESEND_API_KEY: `${secret} ${secret}`,
    EXPO_ACCESS_TOKEN: `${secret} ${secret}`,
    VAPID_PUBLIC_KEY: secret,
    VAPID_PRIVATE_KEY: secret,
    VAPID_SUBJECT: secret,
    SMTP_URL: `https://user:${secret}@mail.example.com`,
    MAIL_FROM: secret,
    PLATFORM_ADMIN_EMAILS: secret,
    CORS_ORIGINS: `https://user:${secret}@example.com`,
    TRUST_PROXY: '',
    OUTBOX_POLL_MS: secret,
    NODE_ENV: secret,
  };
  let message = '';
  try {
    parseConfig(wrong);
  } catch (error) {
    message = (error as Error).message;
  }
  for (const name of Object.keys(wrong)) expect(message).toMatch(new RegExp(`${name}[.\\d]*: \\S`));
  expect(message).toContain('TRUST_PROXY: must not be empty: set 0 to switch it off');
  expect(message).not.toContain(secret);
});
