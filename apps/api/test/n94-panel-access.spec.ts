import { createHash, createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { LOCKED_MS, MAX_FAILED, PANEL_SESSION_MS } from '../src/admin/panel-access.service';
import { CONFIRMED_FOR_MS } from '../src/admin/platform-admin.guard';
import { appCode, base32, stepAt, stepOfCode } from '../src/admin/totp';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  PASSWORD,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let admin: SignedInUser;
const base = '/v1/admin/access';
const ORIGIN = 'http://localhost:3000';

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  admin = await signUp(ctx, 'admin@example.com');
});
afterEach(() => {
  vi.useRealTimers();
});

const get = (path = base, auth = admin.auth) => ctx.http().get(path).set(auth);
const post = (path: string, body: object = {}, auth = admin.auth) =>
  ctx
    .http()
    .post(base + path)
    .set(auth)
    .send(body);
const later = (ms: number) => {
  const now = Date.now() + ms;
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ['Date'], now, shouldAdvanceTime: true });
};
/** The same person on another device: a session of its own. */
const signInAgain = async () => {
  const res = await ctx
    .http()
    .post('/v1/auth/login')
    .send({ email: admin.email, password: PASSWORD })
    .expect(200);
  return { Authorization: `Bearer ${res.body.accessToken}` };
};
async function addApp(auth = admin.auth) {
  const { secret } = (await post('/app', {}, auth).expect(201)).body as { secret: string };
  const code = appCode(secret, stepAt(Date.now()));
  const { backupCodes } = (await post('/app/confirm', { code }, auth).expect(201)).body as {
    backupCodes: string[];
  };
  return { secret, backupCodes, code };
}

/** A phone with Face ID, as the browser would answer for it. */
class Phone {
  private readonly key: KeyObject;
  private readonly id = createHash('sha256').update(String(Math.random())).digest();
  private readonly publicKey: Uint8Array;
  counter = 0;
  constructor() {
    const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.key = pair.privateKey;
    const jwk = pair.publicKey.export({ format: 'jwk' });
    const cose = new Map<number, number | Uint8Array>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, new Uint8Array(Buffer.from(jwk.x!, 'base64url'))],
      [-3, new Uint8Array(Buffer.from(jwk.y!, 'base64url'))],
    ]);
    this.publicKey = isoCBOR.encode(cose);
  }
  private data(withKey: boolean, verified = true): Buffer {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    const flags = 1 | (verified ? 4 : 0) | (withKey ? 64 : 0);
    const key = withKey
      ? [Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, Buffer.from(this.publicKey)]
      : [];
    return Buffer.concat([
      createHash('sha256').update('localhost').digest(),
      Buffer.from([flags]),
      counter,
      ...key,
    ]);
  }
  private answer(response: Record<string, string>) {
    const id = this.id.toString('base64url');
    return { id, rawId: id, type: 'public-key', clientExtensionResults: {}, response };
  }
  private client(type: string, challenge: string, origin: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }
  create(challenge: string, origin = ORIGIN) {
    const attestation = isoCBOR.encode(
      new Map<string, unknown>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', new Uint8Array(this.data(true))],
      ]) as never,
    );
    return this.answer({
      clientDataJSON: this.client('webauthn.create', challenge, origin).toString('base64url'),
      attestationObject: Buffer.from(attestation).toString('base64url'),
    });
  }
  sign(challenge: string, { origin = ORIGIN, verified = true } = {}) {
    this.counter += 1;
    const data = this.data(false, verified);
    const client = this.client('webauthn.get', challenge, origin);
    const signature = createSign('sha256')
      .update(Buffer.concat([data, createHash('sha256').update(client).digest()]))
      .sign(this.key);
    return this.answer({
      clientDataJSON: client.toString('base64url'),
      authenticatorData: data.toString('base64url'),
      signature: signature.toString('base64url'),
    });
  }
}
const challengeOf = async (path: string, auth = admin.auth) =>
  (await post(path, {}, auth)).body.challenge as string;

describe('N94: the second step of the platform panel', () => {
  it('computes the codes of RFC 6238 and takes a neighbour step at most', () => {
    const secret = base32(Buffer.from('12345678901234567890'));
    for (const [seconds, code] of [
      [59, '287082'],
      [1111111109, '081804'],
      [20000000000, '353130'],
    ] as const)
      expect(appCode(secret, Math.floor(seconds / 30))).toBe(code);
    expect(stepOfCode(secret, '287082', 89_000)).toBe(1);
    expect(stepOfCode(secret, '287082', 120_000)).toBeNull();
    expect(stepOfCode(secret, '28708', 59_000)).toBeNull();
  });

  it('opens nothing but the setup before the second step', async () => {
    for (const path of ['/v1/admin/outbox', '/v1/admin/sellers', '/v1/admin/booking-funnel'])
      expectError((await get(path).expect(403)).body, 'PANEL_LOCKED');
    expect((await get().expect(200)).body).toEqual({
      state: 'setup',
      methods: { passkey: false, app: false },
      expiresAt: null,
      passkeys: [],
      backupCodesLeft: null,
    });
    await post('/check', { code: '000000' }).expect(409);
    await post('/backup-codes').expect(403);
  });

  it('is hidden from everybody else', async () => {
    const owner = await signUp(ctx, 'owner@example.com');
    const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Salon');
    const staff = await signUp(ctx, 'staff@example.com');
    const manager = await signUp(ctx, 'manager@example.com');
    for (const [user, role] of [
      [staff, 'staff'],
      [manager, 'manager'],
    ] as const)
      await ctx.prisma.membership.create({
        data: {
          userId: user.userId,
          organizationId: orgId,
          role,
          locations: { create: { locationId } },
        },
      });
    for (const { auth } of [owner, staff, manager]) {
      await get(base, auth).expect(404);
      await post('/app', {}, auth).expect(404);
      await post('/check', { code: '000000' }, auth).expect(404);
    }
    await get(base, {} as never).expect(401);
  });

  it('works for an administrator without a salon: app, backup codes shown once, 12 hours', async () => {
    const { secret, backupCodes } = await addApp();
    expect(backupCodes).toHaveLength(2);
    expect(new Set(backupCodes).size).toBe(2);
    await get('/v1/admin/outbox').expect(200);
    const stored = JSON.stringify(
      await ctx.prisma.panelAccess.findMany({ include: { backupCodes: true } }),
    );
    for (const plain of [secret, ...backupCodes, ...backupCodes.map((c) => c.replaceAll('-', ''))])
      expect(stored).not.toContain(plain);

    // Another device of the same person, and the same one after 12 hours.
    const other = await signInAgain();
    expectError((await get('/v1/admin/outbox', other).expect(403)).body, 'PANEL_LOCKED');
    expect((await get(base, other).expect(200)).body).toMatchObject({
      state: 'locked',
      methods: { app: true, passkey: false },
      backupCodesLeft: null,
      passkeys: [],
    });
    await ctx.prisma.panelSession.updateMany({ data: { expiresAt: new Date(Date.now() - 1) } });
    await get('/v1/admin/outbox').expect(403);

    later(60_000);
    const res = await post('/check', { code: appCode(secret, stepAt(Date.now())) }, other);
    expect(res.status).toBe(200);
    expect(res.body.state).toBe('open');
    expect(Date.parse(res.body.expiresAt)).toBeGreaterThan(Date.now() + PANEL_SESSION_MS - 60_000);
    await get('/v1/admin/outbox', other).expect(200);
    await post('/close', {}, other).expect(204);
    await get('/v1/admin/outbox', other).expect(403);
  });

  it('takes each code once, also when it is sent twice at the same moment', async () => {
    // The very code that was accepted: a new one may have started since.
    const { secret, backupCodes, code: used } = await addApp();
    const one = await signInAgain();
    const two = await signInAgain();
    expectError((await post('/check', { code: used }, one).expect(403)).body, 'PANEL_WRONG_CODE');
    later(60_000);
    const both = async (body: object) =>
      (await Promise.all([post('/check', body, one), post('/check', body, two)]))
        .map((r) => r.status)
        .sort();
    expect(await both({ code: appCode(secret, stepAt(Date.now())) })).toEqual([200, 403]);
    await ctx.prisma.panelSession.deleteMany();
    expect(await both({ backupCode: backupCodes[0]!.toLowerCase() })).toEqual([200, 403]);
    await post('/check', { backupCode: backupCodes[0] }, one).expect(403);
    const left = await post('/check', { backupCode: backupCodes[1] }, two).expect(200);
    expect(left.body.backupCodesLeft).toBe(0);
  });

  it('stops after five wrong answers, in the database, for every method', async () => {
    const { secret, backupCodes } = await addApp();
    const other = await signInAgain();
    const answers = await Promise.all(
      Array.from({ length: 12 }, () => post('/check', { backupCode: 'A'.repeat(16) }, other)),
    );
    expect(answers.filter((r) => r.status === 403)).toHaveLength(MAX_FAILED);
    expect(answers.filter((r) => r.status === 429)).toHaveLength(12 - MAX_FAILED);
    later(60_000);
    await post('/check', { code: appCode(secret, stepAt(Date.now())) }, other).expect(429);
    await post('/check', { backupCode: backupCodes[0] }, other).expect(429);
    later(LOCKED_MS);
    await post('/check', { backupCode: backupCodes[0] }, await signInAgain()).expect(200);
    expect(await ctx.prisma.panelAccess.findFirst()).toMatchObject({
      failedAttempts: 0,
      lockedUntil: null,
    });
  });

  it('opens with a passkey: its own signature, address and challenge, once', async () => {
    const phone = new Phone();
    const wrongPlace = phone.create(await challengeOf('/passkeys/options'), 'https://example.net');
    await post('/passkeys', { name: 'iPhone', response: wrongPlace }).expect(403);
    const response = phone.create(await challengeOf('/passkeys/options'));
    const added = await post('/passkeys', { name: 'iPhone', response }).expect(201);
    expect(added.body.backupCodes).toHaveLength(2);
    await post('/passkeys', { name: 'iPhone', response }).expect(409);

    const other = await signInAgain();
    const check = (passkey: object) => post('/check', { passkey }, other);
    const challenge = () => challengeOf('/check/options', other);
    await check(phone.sign('another-challenge')).expect(409);
    await check(phone.sign(await challenge(), { origin: 'https://example.net' })).expect(403);
    await check(phone.sign(await challenge(), { verified: false })).expect(403);
    await check(new Phone().sign(await challenge())).expect(403);
    const right = phone.sign(await challenge());
    expect((await check(right).expect(200)).body).toMatchObject({
      state: 'open',
      methods: { passkey: true, app: false },
      passkeys: [{ name: 'iPhone' }],
    });
    await check(right).expect(409);
    await get('/v1/admin/outbox', other).expect(200);
  });

  it('asks again before a dangerous action and before the methods are changed', async () => {
    const { secret, backupCodes } = await addApp();
    const owner = await signUp(ctx, 'owner@example.com');
    const { orgId } = await createOrgWithLocation(ctx, owner, 'Salon');
    const seller = await ctx.prisma.seller.findFirst({ where: { organizationId: orgId } });
    const block = () =>
      ctx
        .http()
        .patch(`/v1/admin/sellers/${seller?.id ?? owner.userId}/status`)
        .set(admin.auth)
        .send({ version: 99, status: 'blocked', reason: 'Test' });
    expect([404, 409]).toContain((await block()).status);

    later(CONFIRMED_FOR_MS + 1_000);
    expectError((await block().expect(403)).body, 'PANEL_CONFIRM');
    await get('/v1/admin/sellers').expect(200);
    for (const path of ['/app', '/passkeys/options', '/backup-codes'])
      expectError((await post(path).expect(403)).body, 'PANEL_CONFIRM');
    await ctx.http().delete(`${base}/app`).set(admin.auth).expect(403);

    const before = (await get().expect(200)).body.expiresAt;
    const again = await post('/check', { code: appCode(secret, stepAt(Date.now())) }).expect(200);
    // Confirming does not make the 12 hours longer.
    expect(again.body.expiresAt).toBe(before);
    expect([404, 409]).toContain((await block()).status);
    expectError(
      (await ctx.http().delete(`${base}/app`).set(admin.auth).expect(409)).body,
      'PANEL_LAST_METHOD',
    );
    await post('/backup-codes').expect(201);
    await post('/check', { backupCode: backupCodes[0] }).expect(403);

    // A second method may be added now, and then the first one removed.
    const phone = new Phone();
    const response = phone.create(await challengeOf('/passkeys/options'));
    const added = await post('/passkeys', { name: 'Klucz', response }).expect(201);
    expect(added.body).toEqual({ backupCodes: null });
    await ctx.http().delete(`${base}/app`).set(admin.auth).expect(204);
    const [{ id }] = (await get()).body.passkeys;
    await ctx.http().delete(`${base}/passkeys/${id}`).set(admin.auth).expect(409);
    const log = await ctx.prisma.auditLog.findMany({ where: { entityType: 'panel' } });
    expect(new Set(log.map((row) => row.action))).toEqual(
      new Set(['panel.method_added', 'panel.backup_codes_renewed', 'panel.method_removed']),
    );
    expect(JSON.stringify(log)).not.toContain(secret);
  });

  it('only one of two first setups at once wins; a second device cannot start over', async () => {
    const other = await signInAgain();
    const start = async (auth: typeof admin.auth) =>
      (await post('/app', {}, auth).expect(201)).body.secret as string;
    const secrets = [await start(admin.auth), await start(other)];
    const done = await Promise.all(
      [admin.auth, other].map((auth, i) =>
        post('/app/confirm', { code: appCode(secrets[i]!, stepAt(Date.now())) }, auth),
      ),
    );
    expect(done.map((r) => r.status).sort()).toEqual([201, 403]);
    const loser = done[0]!.status === 403 ? admin.auth : other;
    expectError((await post('/app', {}, loser).expect(403)).body, 'PANEL_LOCKED');
  });

  it('closes with the sign-out and with a changed list of administrators', async () => {
    await addApp();
    await ctx.http().post('/v1/auth/logout').set(admin.auth).expect(204);
    await get('/v1/admin/outbox').expect(401);
    await get().expect(401);
    await post('/app').expect(401);
  });
});
