import { afterAll, beforeAll, expect, it } from 'vitest';
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { APP_CONFIG } from '../src/config/config';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, resetState, type TestContext } from './helpers';

let ctx: TestContext;
let raw: PrismaClient;

beforeAll(async () => {
  ctx = await createTestApp();
  await resetState(ctx);
});
afterAll(async () => {
  await raw?.$disconnect();
  await ctx.app.close();
});

it('keeps times correct when the database server is not set to UTC', async () => {
  const [row] = await ctx.prisma.$queryRaw<{ name: string }[]>`select current_database() as name`;
  const database = `"${row!.name}"`;
  // Only this test database: it stands in for a server configured with a local time zone.
  await ctx.prisma.$executeRawUnsafe(`alter database ${database} set timezone to 'Europe/Warsaw'`);
  try {
    raw = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
    });
    const [plain] = await raw.$queryRaw<{ zone: string }[]>`
      select current_setting('timezone') as zone`;
    expect(plain!.zone).toBe('Europe/Warsaw');

    const service = new PrismaService(ctx.app.get(APP_CONFIG));
    try {
      const sent = new Date('2027-01-15T10:00:00.000Z');
      const [saved] = await service.$queryRaw<{ epoch: number; back: Date }[]>`
        select extract(epoch from ${sent}::timestamptz)::float8 as epoch, ${sent}::timestamptz as back`;
      expect(saved!.epoch * 1000).toBe(sent.getTime());
      expect(saved!.back.getTime()).toBe(sent.getTime());
    } finally {
      await service.$disconnect();
    }
  } finally {
    await ctx.prisma.$executeRawUnsafe(`alter database ${database} reset timezone`);
  }
});
