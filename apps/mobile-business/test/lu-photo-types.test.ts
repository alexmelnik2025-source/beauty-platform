import { expect, it, vi } from 'vitest';
import { checkedPhotoType } from '../src/screens/ProfilePhotos';

vi.mock('expo-image-picker', () => ({}));
vi.mock('react-native', () => vi.importActual('react-native-web'));

it.each<[string, string | undefined, string | null]>([
  ['image/gif', 'image/jpeg', null],
  ['image/svg+xml', undefined, null],
  ['image/jpeg', 'image/heic', 'image/jpeg'],
  ['image/webp', 'image/png', 'image/webp'],
  ['application/octet-stream', 'image/png', 'image/png'],
  ['', 'image/gif', null],
  ['', undefined, 'image/jpeg'],
])('resolves file type %s with picker type %s', (actual, selected, expected) => {
  expect(checkedPhotoType(new Blob([], { type: actual }), selected)).toBe(expected);
});
