import { afterEach, expect, it, jest } from '@jest/globals';
import { clientLocation } from '../src/clientLocation';
import { locate } from '../src/location';

jest.mock('../src/location', () => ({ locate: jest.fn() }));

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const place = { latitude: 52, longitude: 21 };
function installPermissions() {
  const query = jest.fn<() => Promise<{ state: string }>>();
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { permissions: { query } },
  });
  return query;
}

afterEach(() => {
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
  else Reflect.deleteProperty(globalThis, 'navigator');
  jest.resetAllMocks();
});

it.each(['denied', 'prompt'])('skips lookup when permission is %s', async (state) => {
  installPermissions().mockResolvedValue({ state });
  await expect(clientLocation(false)).resolves.toBeNull();
  expect(locate).not.toHaveBeenCalled();
});

it('skips lookup when querying permissions fails', async () => {
  installPermissions().mockRejectedValue(new Error('Unavailable'));
  await expect(clientLocation(false)).resolves.toBeNull();
  expect(locate).not.toHaveBeenCalled();
});

it('uses an existing geolocation grant', async () => {
  const query = installPermissions().mockResolvedValue({ state: 'granted' });
  jest.mocked(locate).mockResolvedValue(place);
  await expect(clientLocation(false)).resolves.toEqual(place);
  expect(query).toHaveBeenCalledWith({ name: 'geolocation' });
  expect(locate).toHaveBeenCalledWith();
});

it('starts an explicit lookup without checking the existing permission', async () => {
  const query = installPermissions();
  jest.mocked(locate).mockResolvedValue(place);
  await expect(clientLocation(true)).resolves.toEqual(place);
  expect(query).not.toHaveBeenCalled();
});
