import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { serializable } from '../src/common/serializable';
import { CatalogService } from '../src/scheduling/catalog.service';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let owner: SignedInUser;
let path: string;
const key = 'service-retry-001';
const service = { name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 7000 };

beforeEach(async () => {
  ctx = await createTestApp();
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@retry.test');
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Retry');
  path = `/v1/organizations/${orgId}/locations/${locationId}/services`;
});
afterEach(async () => {
  await ctx.app.close();
  vi.restoreAllMocks();
});

const send = (body = service, user = owner) =>
  ctx.http().post(path).set(user.auth).set('Idempotency-Key', key).send(body);

it('retries only the response write after a temporary failure', async () => {
  const { update } = ctx.prisma.idempotencyKey;
  const write = vi
    .spyOn(ctx.prisma.idempotencyKey, 'update')
    .mockImplementation(update)
    .mockRejectedValueOnce(new Error('offline'));
  const first = await send();
  expect(write).toHaveBeenCalled();
  const retry = await send().expect(201);
  expect(await ctx.prisma.service.count()).toBe(1);
  expect(first.status).toBe(201);
  expect(retry.body).toEqual(first.body);
});

it('keeps the successful action protected even if the response cannot be stored', async () => {
  const write = vi
    .spyOn(ctx.prisma.idempotencyKey, 'update')
    .mockRejectedValue(new Error('write failed'));
  const first = await send();
  write.mockRestore();
  const saved = await ctx.prisma.idempotencyKey.findFirst();
  expect(saved?.expiresAt.getTime()).toBeGreaterThan(Date.now() + 23 * 60 * 60_000);
  const retry = await send();
  expect(await ctx.prisma.service.count()).toBe(1);
  expect(first.status).toBe(201);
  expect(retry.status).toBe(409);
  expectError(
    (await send({ ...service, name: 'Other' }).expect(422)).body,
    'IDEMPOTENCY_KEY_REUSED',
  );
});

it('renews a live reservation and rejects a concurrent tap while the handler is slow', async () => {
  const keys = ctx.prisma.idempotencyKey;
  const catalog = ctx.app.get(CatalogService);
  const create = catalog.createService.bind(catalog);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    vi.spyOn(catalog, 'createService').mockImplementationOnce(async (...args) => {
      const row = await keys.findFirstOrThrow();
      // Near the end of the lease, run the renewal without waiting several minutes.
      await keys.update({
        where: { id: row.id },
        data: { expiresAt: new Date(Date.now() + 1000) },
      });
      await vi.advanceTimersByTimeAsync(120_000);
      await vi.waitFor(async () => {
        const renewed = await keys.findUniqueOrThrow({ where: { id: row.id } });
        expect(renewed.expiresAt.getTime()).toBeGreaterThan(Date.now() + 60_000);
      });
      expectError((await send().expect(409)).body, 'REQUEST_IN_PROGRESS');
      return create(...args);
    });
    const first = await send().expect(201);
    expect((await send().expect(201)).body).toEqual(first.body);
    expect(await ctx.prisma.service.count()).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

it('allows a retry after a restart before the service was created', async () => {
  // Capture the actual reservation at handler entry, then restore that database state
  // as if the process had stopped there without running its error cleanup.
  const snapshot = () => ctx.prisma.idempotencyKey.findFirstOrThrow();
  let pending: Awaited<ReturnType<typeof snapshot>> | undefined;
  vi.spyOn(ctx.app.get(CatalogService), 'createService').mockImplementationOnce(async () => {
    pending = await snapshot();
    throw new Error('interrupted');
  });
  await send().expect(500);
  if (!pending) throw new Error('Missing reservation');
  const elapsed = 10 * 60_000;
  await ctx.prisma.idempotencyKey.create({
    data: {
      ...pending,
      responseBody: undefined,
      createdAt: new Date(pending.createdAt.getTime() - elapsed),
      expiresAt: new Date(pending.expiresAt.getTime() - elapsed),
    },
  });
  const results = await Promise.all([send(), send()]);
  expect(results.map((r) => r.status)).toContain(201);
  const retry = await send().expect(201);
  expect(await ctx.prisma.service.findMany({ select: { id: true } })).toEqual([
    { id: retry.body.id },
  ]);
});

it.each(['expired', 'removed'])(
  'claims the key again if it was %s between the collision and the read',
  async (state) => {
    await send().expect(201);
    const keys = ctx.prisma.idempotencyKey;

    const { findUnique } = keys;
    const reader: { findUnique: (args: Parameters<typeof findUnique>[0]) => Promise<unknown> } =
      keys;
    const read = vi
      .spyOn(reader, 'findUnique')
      .mockImplementation(findUnique)
      .mockImplementationOnce(async (args) => {
        await keys.updateMany({ where: { key }, data: { expiresAt: new Date(0) } });
        if (state === 'removed') await keys.deleteMany({ where: { key } });
        return findUnique(args);
      });
    const next = await send().expect(201);
    expect(read).toHaveBeenCalled();
    const retry = await send().expect(201);
    expect(retry.body.id).toBe(next.body.id);
    expect(await ctx.prisma.service.count()).toBe(2);
  },
);

it('a late response cannot overwrite a newer reservation for the same key', async () => {
  const keys = ctx.prisma.idempotencyKey;
  const catalog = ctx.app.get(CatalogService);
  const create = catalog.createService.bind(catalog);
  vi.spyOn(catalog, 'createService').mockImplementationOnce(async (...args) => {
    const result = await create(...args);
    const { scope, requestHash, expiresAt } = await keys.findFirstOrThrow();
    await keys.deleteMany({ where: { key } });
    await keys.create({
      data: { scope, key, requestHash, expiresAt, completed: true, responseBody: { id: 'newer' } },
    });
    return result;
  });
  await send().expect(201);
  expect((await send().expect(201)).body).toEqual({ id: 'newer' });
});

it('rejects a changed body and a different salon owner without replaying or writing', async () => {
  const other = await signUp(ctx, 'other@retry.test');
  await createOrgWithLocation(ctx, other, 'Other');
  const first = await send().expect(201);
  expectError(
    (await send({ ...service, durationMinutes: 45 }).expect(422)).body,
    'IDEMPOTENCY_KEY_REUSED',
  );
  await send(service, other).expect(404);
  expect(await ctx.prisma.service.findMany({ select: { id: true } })).toEqual([
    { id: first.body.id },
  ]);
  expect(await ctx.prisma.idempotencyKey.count()).toBe(1);
});

it('commits each increment once when PostgreSQL makes one writer retry', async () => {
  const { body } = await send().expect(201);
  const where = { id: body.id };
  let reads = 0;
  let release!: () => void;
  const bothRead = new Promise<void>((resolve) => {
    release = resolve;
  });
  const increment = () =>
    serializable(ctx.prisma, async (tx) => {
      const row = await tx.service.findUniqueOrThrow({ where });
      if (++reads === 2) release();
      await bothRead;
      await tx.service.update({ where, data: { version: row.version + 1 } });
    });
  await Promise.all([increment(), increment()]);
  expect(reads).toBeGreaterThan(2);
  expect((await ctx.prisma.service.findUniqueOrThrow({ where })).version).toBe(body.version + 2);
});

it('keeps individual email limits separate on shared Wi-Fi while enforcing the IP limit', async () => {
  const code = (email: string) =>
    ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' });
  for (let i = 0; i < 5; i++) await code('one@retry.test').expect(202);
  await code('one@retry.test').expect(429);
  for (const offset of [0, 7]) {
    await Promise.all(
      Array.from({ length: 7 }, (_, i) => code(`guest${offset + i}@retry.test`).expect(202)),
    );
  }
  expectError((await code('extra@retry.test').expect(429)).body, 'RATE_LIMITED');
});
