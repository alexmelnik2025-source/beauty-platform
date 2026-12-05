import { expect, it, vi } from 'vitest';
import { wishUploadType } from '../src/WishPhotosPicker';

vi.mock('expo-image-picker', () => ({}));
vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('expo-secure-store', () => ({}));

const asset = { uri: 'local', height: 10, width: 10, mimeType: 'image/jpeg' };

it('checks the actual browser file before upload', () => {
  const file = new File(['data'], 'photo.gif', { type: 'image/gif' });
  expect(() => wishUploadType({ ...asset, file }, file)).toThrow(
    expect.objectContaining({ code: 'UNSUPPORTED_PHOTO' }),
  );
  const png = new File(['data'], 'photo.png', { type: 'image/png' });
  expect(wishUploadType({ ...asset, file: png }, png)).toBe('image/png');
});

it('keeps native picker conversion support', () => {
  expect(wishUploadType({ ...asset, mimeType: 'image/heic' }, new Blob())).toBe('image/jpeg');
});
