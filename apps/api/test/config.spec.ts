import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig, preferIpv4Loopback } from '../src/config/config';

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
