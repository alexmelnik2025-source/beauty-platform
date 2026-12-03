import type { ImagePickerAsset } from 'expo-image-picker';
import { afterEach, expect, it, vi } from 'vitest';
import { MAX_WISH_PHOTOS } from '../src/api';
import {
  MAX_WISH_PHOTO_BYTES,
  readWishPhoto,
  remainingWishUploads,
  selectedWishPhotos,
} from '../src/wishes';

const assets: ImagePickerAsset[] = ['one', 'two', 'three', 'four'].map((uri) => ({
  uri,
  width: 10,
  height: 10,
}));
const signal = new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());

it('accepts cancellation, an empty gallery and more selections than available places', () => {
  expect(selectedWishPhotos({ canceled: true, assets: null }, 3)).toEqual([]);
  expect(selectedWishPhotos({ canceled: false, assets: [] }, 3)).toEqual([]);
  const picked = { canceled: false, assets } as const;
  expect(selectedWishPhotos(picked, MAX_WISH_PHOTOS)).toEqual(assets.slice(0, 3));
  expect(selectedWishPhotos(picked, 1)).toEqual(assets.slice(0, 1));
  expect(selectedWishPhotos(picked, 0)).toEqual([]);
});

it('accepts exactly 3 MiB and rejects one additional byte before uploading', async () => {
  const exact = new File([new Uint8Array(MAX_WISH_PHOTO_BYTES)], 'exact.jpg');
  const large = new File([exact, 'x'], 'large.jpg');
  await expect(readWishPhoto({ uri: 'local', file: exact }, signal)).resolves.toBe(exact);
  await expect(readWishPhoto({ uri: 'local', file: large }, signal)).rejects.toMatchObject({
    code: 'PHOTO_TOO_LARGE',
  });
});

it('retries reading the same selected asset without uploading an HTTP error page', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('Unavailable', { status: 503 }))
    .mockResolvedValueOnce(new Response('photo'));
  vi.stubGlobal('fetch', fetcher);
  await expect(readWishPhoto(assets[0]!, signal)).rejects.toMatchObject({ status: 503 });
  const blob = await readWishPhoto(assets[0]!, signal);
  expect(await blob.text()).toBe('photo');
  expect(fetcher.mock.calls).toEqual(Array(2).fill(['one', { signal }]));
});

it('resumes the pending photos according to whether the failed POST reached the salon', () => {
  const pending = assets.slice(1, 3);
  const knownIds = ['first'];
  expect(remainingWishUploads(pending, knownIds, [{ id: 'first' }])).toEqual(pending);
  expect(remainingWishUploads(pending, knownIds, [{ id: 'first' }, { id: 'second' }])).toEqual([
    assets[2],
  ]);
});
