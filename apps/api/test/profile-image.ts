import sharp from 'sharp';
import { expect } from 'vitest';
import type { TestContext } from './helpers';

export const sampleImage = (format: 'png' | 'jpeg', width = 8) =>
  sharp({ create: { width, height: 8, channels: 3, background: '#568099' } })
    .toFormat(format)
    .toBuffer();

export const phoneImage = () =>
  sharp({ create: { width: 16, height: 8, channels: 3, background: '#568099' } })
    .withExif({
      IFD0: { Model: 'Test phone' },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '52/1 14/1 0/1',
        GPSLongitudeRef: 'E',
        GPSLongitude: '21/1 0/1 0/1',
      },
    })
    .jpeg()
    .toBuffer();

// The test holds a row lock until all competing HTTP requests reach the write.
export async function waitForPhotoWrites(ctx: TestContext, count: number) {
  const waiting = async () => {
    const rows = await ctx.prisma.$queryRaw<unknown[]>`
      SELECT 1 FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'
    `;
    return rows.length;
  };
  await expect.poll(waiting, { timeout: 3000 }).toBe(count);
}
