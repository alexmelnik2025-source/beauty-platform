import { Readable } from 'node:stream';
import type { Request } from 'express';
import { expect, it } from 'vitest';
import {
  MAX_PHOTO_BYTES,
  readImageBody,
  readOriginalPhoto,
  resizePhoto,
} from '../src/scheduling/photos.service';
import { grayscalePhoto } from './f010-photo-fixture';
import { sampleImage } from './profile-image';

function upload(...chunks: Buffer[]) {
  return Object.assign(Readable.from(chunks), {
    headers: { 'content-type': 'image/png' },
  }) as Request;
}

it('limits the stored photo even when resizing a small grayscale PNG expands it to RGB', async () => {
  const bytes = await grayscalePhoto();
  expect(bytes.length).toBeLessThan(MAX_PHOTO_BYTES);
  await expect(
    resizePhoto(upload(bytes), 1600).then((photo) => photo.sizeBytes),
  ).rejects.toMatchObject({
    status: 413,
    code: 'PHOTO_TOO_LARGE',
  });
});

it('counts all chunks even without a declared length', async () => {
  const bytes = await sampleImage('png');
  await expect(readImageBody(upload(bytes, Buffer.alloc(1)), bytes.length)).rejects.toMatchObject({
    status: 413,
    code: 'PHOTO_TOO_LARGE',
  });
});

it('accepts the exact limit and uses the actual image type', async () => {
  const bytes = await sampleImage('jpeg');
  await expect(readImageBody(upload(bytes), bytes.length)).resolves.toEqual({
    bytes,
    type: 'image/jpeg',
  });
});

it('rejects a damaged PNG even if the header is intact', async () => {
  const bytes = await sampleImage('png');
  await expect(resizePhoto(upload(bytes.subarray(0, 40)), 1600)).rejects.toMatchObject({
    status: 415,
    code: 'UNSUPPORTED_PHOTO',
  });
});

it('rejects a damaged catalog original with an intact PNG header', async () => {
  const bytes = await sampleImage('png');
  const incomplete = bytes.subarray(0, bytes.length - 24);
  await expect(readOriginalPhoto(upload(incomplete))).rejects.toMatchObject({
    status: 415,
    code: 'UNSUPPORTED_PHOTO',
  });
});

it('keeps the original bytes and type of a valid catalog photo', async () => {
  const bytes = await sampleImage('jpeg');
  await expect(readOriginalPhoto(upload(bytes))).resolves.toEqual({ bytes, type: 'image/jpeg' });
});
