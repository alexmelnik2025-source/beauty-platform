import type { Response } from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { codeFromEmail, createTestApp, expectError, resetState, type TestContext } from './helpers';

const email = 'h025@example.com';
let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
  await ctx.app.listen(0, '127.0.0.1');
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
});

afterEach(() => {
  vi.useRealTimers();
});

async function requestCode() {
  const sent = await ctx.http().post('/v1/client/auth/code').send({ email }).expect(202);
  const expiresAt = Date.parse(sent.body.codeExpiresAt);
  expect(expiresAt).toBe(Date.now() + 10 * 60_000);
  return { code: codeFromEmail(ctx, email), expiresAt };
}

const verify = (code: string, clientType: 'mobile' | 'web' = 'mobile') =>
  ctx.http().post('/v1/client/auth/verify').send({ email, code, clientType });

const different = (code: string) => (code === '000000' ? '000001' : '000000');

function expectRefusal(reply: Response, status: number, error: string) {
  expect(reply.status).toBe(status);
  expectError(reply.body, error);
  expect(reply.body.token).toBeUndefined();
  expect(reply.headers['set-cookie']).toBeUndefined();
}

// Keep the row locked until the HTTP requests are queued in PostgreSQL.
async function waitForCodeWrites(count: number) {
  const waiting = () => ctx.prisma.$queryRaw`
    SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
      AND wait_event_type = 'Lock' AND query LIKE '%client_login_code%'`;
  await expect.poll(waiting, { timeout: 3000 }).toHaveLength(count);
}

describe('H025: client sign-in codes', () => {
  it('accepts the code until the last millisecond, only once across web and mobile', async () => {
    const { code, expiresAt } = await requestCode();
    vi.setSystemTime(expiresAt - 1);
    const replies = await Promise.all([verify(code, 'web'), verify(code)]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 400]);
    const winner = replies.find((reply) => reply.status === 200)!;
    expect(winner.body.person.email).toBe(email);
    expectRefusal(
      replies.find((reply) => reply.status === 400)!,
      400,
      'CODE_NOT_SENT',
    );
    expectRefusal(await verify(code), 400, 'CODE_NOT_SENT');
    expect(await ctx.prisma.clientSession.count()).toBe(1);
  });

  it.each(['correct', 'wrong'])(
    'rejects a %s code that expires while verification waits for the row',
    async (kind) => {
      const { code, expiresAt } = await requestCode();
      vi.setSystemTime(expiresAt - 1);
      let pending!: Promise<Response>;
      await ctx.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM client_login_code WHERE email = ${email} FOR UPDATE`;
        pending = verify(kind === 'correct' ? code : different(code)).then((reply) => reply);
        await waitForCodeWrites(1);
        vi.setSystemTime(expiresAt);
      });
      expectRefusal(await pending, 410, 'CODE_EXPIRED');
      expect(await ctx.prisma.clientSession.count()).toBe(0);
      expect(await ctx.prisma.person.count()).toBe(0);
      expect(await ctx.prisma.clientLoginCode.findUnique({ where: { email } })).toMatchObject({
        attempts: 0,
      });
    },
  );

  it('keeps the replacement intact when another device is still checking the old code', async () => {
    const { code } = await requestCode();
    vi.setSystemTime(Date.now() + 60_000);
    let resend!: ReturnType<typeof requestCode>;
    let pending!: Promise<Response>;
    await ctx.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM client_login_code WHERE email = ${email} FOR UPDATE`;
      resend = requestCode();
      await waitForCodeWrites(1);
      pending = verify(code).then((reply) => reply);
      await waitForCodeWrites(2);
    });

    const fresh = await resend;
    expectRefusal(await pending, 400, 'CODE_NOT_SENT');
    expect(await ctx.prisma.clientSession.count()).toBe(0);
    expect(await ctx.prisma.clientLoginCode.findUnique({ where: { email } })).toMatchObject({
      attempts: 0,
      expiresAt: new Date(fresh.expiresAt),
    });
    await verify(fresh.code, 'web').expect(200);
  });

  it('shares five attempts across devices and starts over only for the replacement code', async () => {
    const { code } = await requestCode();
    for (let i = 0; i < 5; i++) {
      const reply = await verify(different(code), i % 2 ? 'web' : 'mobile');
      expectRefusal(reply, 400, 'INVALID_CODE');
      expect(reply.body.error.details[0].message).toBe(`${4 - i} attempts left`);
    }
    expectRefusal(await verify(code, 'web'), 429, 'TOO_MANY_ATTEMPTS');
    expect(await ctx.prisma.clientSession.count()).toBe(0);

    const fresh = await requestCode();
    for (let i = 0; i < 4; i++) {
      expectRefusal(await verify(different(fresh.code)), 400, 'INVALID_CODE');
    }
    await verify(fresh.code, 'web').expect(200);
    expect(await ctx.prisma.clientSession.count()).toBe(1);
  });
});
