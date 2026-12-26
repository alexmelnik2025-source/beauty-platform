import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  codeFromEmail,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

const email = 'login@example.com';
let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
  // Share one listening server across all concurrent Supertest requests.
  await ctx.app.listen(0, '127.0.0.1');
});

afterAll(async () => {
  await ctx.app.close();
});

describe.each([
  { account: 'staff', requestPath: '/v1/auth/code', verifyPath: '/v1/auth/code/verify' },
  { account: 'client', requestPath: '/v1/client/auth/code', verifyPath: '/v1/client/auth/verify' },
])('$account sign-in codes', ({ account, requestPath, verifyPath }) => {
  beforeEach(async () => {
    await resetState(ctx);
    if (account === 'staff') await signUp(ctx, email);
    await ctx.http().post(requestPath).send({ email }).expect(202);
  });

  const verify = (code: string, address = email) =>
    ctx.http().post(verifyPath).send({ email: address, code, clientType: 'mobile' });

  it('counts exactly five wrong attempts across twenty concurrent submissions', async () => {
    const code = codeFromEmail(ctx, email);
    const wrong = code === '000000' ? '111111' : '000000';
    const replies = await Promise.all(Array.from({ length: 20 }, () => verify(wrong)));
    const counted = replies.filter((reply) => reply.status === 400);
    expect(counted).toHaveLength(5);
    for (const reply of counted) expectError(reply.body, 'INVALID_CODE');
    expect(counted.map((reply) => reply.body.error.details[0].message).sort()).toEqual(
      [0, 1, 2, 3, 4].map((n) => `${n} attempts left`),
    );
    const locked = replies.filter((reply) => reply.status === 429);
    expect(locked).toHaveLength(15);
    for (const reply of locked) expectError(reply.body, 'TOO_MANY_ATTEMPTS');
    const stored =
      account === 'staff'
        ? await ctx.prisma.staffLoginCode.findUniqueOrThrow({ where: { email } })
        : await ctx.prisma.clientLoginCode.findUniqueOrThrow({ where: { email } });
    expect(stored.attempts).toBe(5);
    expectError((await verify(code).expect(429)).body, 'TOO_MANY_ATTEMPTS');
  });

  it('accepts a code just once when two devices submit it together', async () => {
    const code = codeFromEmail(ctx, email);
    const replies = await Promise.all([verify(code), verify(code)]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 400]);
    expectError(replies.find((reply) => reply.status === 400)!.body, 'CODE_NOT_SENT');
  });

  it('rejects another address and superseded codes without consuming the new code', async () => {
    const old = codeFromEmail(ctx, email);
    expectError((await verify(old, 'other@example.com').expect(400)).body, 'CODE_NOT_SENT');
    // A resend can draw the same six digits. Exercise two distinct codes.
    let fresh = old;
    for (let i = 0; i < 3 && fresh === old; i++) {
      await ctx.http().post(requestPath).send({ email }).expect(202);
      fresh = codeFromEmail(ctx, email);
    }
    expectError((await verify(old).expect(400)).body, 'INVALID_CODE');
    await verify(fresh).expect(200);
  });
});
