import { Readable } from 'node:stream';
import type { Request } from 'express';
import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';
import { readOriginalPhoto, resizePhoto } from '../src/scheduling/photos.service';
import { fetchProductImage } from '../src/shop/integrations/product-photos';
import { phoneImage, sampleImage } from './profile-image';

function upload(bytes: Buffer) {
  return Object.assign(Readable.from([bytes]), {
    headers: { 'content-type': 'image/jpeg' },
  }) as Request;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

async function rotatedPhoneImage(format: 'jpeg' | 'png' | 'webp') {
  const bytes = await sharp(await phoneImage())
    .withMetadata({ orientation: 6 })
    .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/">Private location</x:xmpmeta>')
    .toFormat(format)
    .toBuffer();
  const metadata = await sharp(bytes).metadata();
  expect(metadata.exif?.includes('Test phone')).toBe(true);
  expect(metadata.orientation).toBe(6);
  expect(metadata.xmp).toBeDefined();
  return bytes;
}

async function expectCleanPhoto(bytes: Uint8Array, format: string) {
  const metadata = await sharp(bytes).metadata();
  expect(metadata).toMatchObject({ format, width: 8, height: 16 });
  expect(metadata.orientation).toBeUndefined();
  expect(metadata.exif).toBeUndefined();
  expect(metadata.xmp).toBeUndefined();
  expect(metadata.icc).toBeUndefined();
}

it.each(['jpeg', 'png', 'webp'] as const)(
  'cleans and auto-orients %s catalog uploads',
  async (format) => {
    const photo = await readOriginalPhoto(upload(await rotatedPhoneImage(format)));
    expect(photo.type).toBe(`image/${format}`);
    await expectCleanPhoto(photo.bytes, format);
  },
);

it('cleans imported product photos before storage', async () => {
  const input = await rotatedPhoneImage('jpeg');
  vi.stubGlobal('fetch', async () => new Response(new Uint8Array(input)));
  const photo = await fetchProductImage('https://93.184.215.14/item.jpg');
  expect(photo?.type).toBe('image/jpeg');
  await expectCleanPhoto(photo!.bytes, 'jpeg');
});

it('auto-orients small salon and portfolio photos before stripping metadata', async () => {
  const photo = await resizePhoto(upload(await rotatedPhoneImage('jpeg')), 1600);
  expect(photo.sizeBytes).toBe(photo.data.length);
  await expectCleanPhoto(photo.data, 'jpeg');
});

it('removes JPEG comments that sharp does not list in metadata from small gallery and portfolio photos', async () => {
  const jpeg = await sampleImage('jpeg');
  const comment = Buffer.from('Private location');
  const input = Buffer.concat([
    jpeg.subarray(0, 2),
    Buffer.from([0xff, 0xfe, 0, comment.length + 2]),
    comment,
    jpeg.subarray(2),
  ]);
  const photo = await resizePhoto(upload(input), 1600);
  expect(Buffer.from(photo.data).includes(comment)).toBe(false);
});

it.each(['jpeg', 'png', 'webp'] as const)(
  'discards trailing data on small %s photos',
  async (format) => {
    const clean = await sharp(await sampleImage('png'))
      .toFormat(format)
      .toBuffer();
    const trailer = Buffer.from('Private location');
    const photo = await resizePhoto(upload(Buffer.concat([clean, trailer])), 1600);
    expect(Buffer.from(photo.data).includes(trailer)).toBe(false);
    expect(photo.contentType).toBe(`image/${format}`);
    expect(photo.sizeBytes).toBe(photo.data.length);
  },
);

it('keeps plain PNG and WebP files byte for byte', async () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
    'base64',
  );
  const webp = await sharp(await sampleImage('png'))
    .webp()
    .toBuffer();
  for (const bytes of [png, webp]) {
    expect((await readOriginalPhoto(upload(bytes))).bytes).toEqual(bytes);
  }
});
