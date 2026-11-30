import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { uploadErrorText } from '../src/salonPhotos';
import { uploadPickedStaffPhoto } from '../src/screens/StaffProfileSection';

const pick = vi.hoisted(() => vi.fn());
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: pick }));
vi.mock('react-native', () => vi.importActual('react-native-web'));

const selected = { canceled: false, assets: [{ uri: 'file:///staff.png', mimeType: 'image/png' }] };
afterEach(() => {
  vi.unstubAllGlobals();
  pick.mockReset();
});

it('does not read or upload a late gallery selection after leaving', async () => {
  const controller = new AbortController();
  const read = vi.fn();
  const upload = vi.fn();
  vi.stubGlobal('fetch', read);
  pick.mockResolvedValue(selected);
  const result = uploadPickedStaffPhoto(controller.signal, upload);
  controller.abort();
  expect(await result).toBe('canceled');
  expect(read).not.toHaveBeenCalled();
  expect(upload).not.toHaveBeenCalled();
});

it('passes the screen signal to the file read and ignores a late blob', async () => {
  const controller = new AbortController();
  const upload = vi.fn();
  const read = vi.fn(async () => ({
    blob: async () => {
      controller.abort();
      return new Blob(['photo']);
    },
  }));
  vi.stubGlobal('fetch', read);
  pick.mockResolvedValue(selected);
  expect(await uploadPickedStaffPhoto(controller.signal, upload)).toBe('canceled');
  expect(read).toHaveBeenCalledWith(selected.assets[0]!.uri, { signal: controller.signal });
  expect(upload).not.toHaveBeenCalled();
});

it('rejects an oversized file and accepts one at the server limit', async () => {
  const limit = 3 * 1024 * 1024;
  const signal = new AbortController().signal;
  const upload = vi.fn();
  pick.mockResolvedValue(selected);
  const read = vi.fn();
  vi.stubGlobal('fetch', read);
  for (const size of [limit + 1, limit]) {
    const blob = new Blob([new Uint8Array(size)], { type: 'image/png' });
    read.mockResolvedValue({ blob: async () => blob });
    if (size > limit) {
      expect(await uploadPickedStaffPhoto(signal, upload)).toBe('photoTooLarge');
      expect(upload).not.toHaveBeenCalled();
    } else {
      expect(await uploadPickedStaffPhoto(signal, upload)).toBe('saved');
      expect(upload).toHaveBeenCalledWith(blob, 'image/png');
    }
  }
});

it('explains an unsupported photo and allows a second selection', async () => {
  const signal = new AbortController().signal;
  const blob = new Blob(['picture'], { type: 'image/png' });
  const upload = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(415, 'Unsupported photo'))
    .mockResolvedValueOnce({});
  pick.mockResolvedValue(selected);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ blob: async () => blob }));
  const t = DICTIONARIES.pl;
  await expect(
    uploadPickedStaffPhoto(signal, upload).catch((e) => uploadErrorText(e, t)),
  ).resolves.toBe(t.salon.photoBadType);
  expect(await uploadPickedStaffPhoto(signal, upload)).toBe('saved');
});

it('ignores an upload response received after navigation', async () => {
  const controller = new AbortController();
  pick.mockResolvedValue(selected);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Blob(['photo']))));
  expect(await uploadPickedStaffPhoto(controller.signal, async () => controller.abort())).toBe(
    'canceled',
  );
});
