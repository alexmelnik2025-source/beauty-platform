import { afterEach, expect, it, jest } from '@jest/globals';
import { getForegroundPermissionsAsync, requestForegroundPermissionsAsync } from 'expo-location';
import { clientLocation } from '../src/clientLocation.native';
import { locate } from '../src/location';

jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
}));
jest.mock('../src/location', () => ({ locate: jest.fn() }));
afterEach(() => {
  jest.resetAllMocks();
});

it.each([true, false])('uses the selected permission method (request=%s)', async (request) => {
  const selected = request ? requestForegroundPermissionsAsync : getForegroundPermissionsAsync;
  const unused = request ? getForegroundPermissionsAsync : requestForegroundPermissionsAsync;
  jest.mocked(selected).mockImplementation(
    async () =>
      ({
        granted: true,
        canAskAgain: true,
        expires: 'never',
        status: 'granted',
      }) as Awaited<ReturnType<typeof selected>>,
  );
  const place = { latitude: 52, longitude: 21 };
  jest.mocked(locate).mockResolvedValue(place);
  await expect(clientLocation(request)).resolves.toEqual(place);
  expect(selected).toHaveBeenCalledTimes(1);
  expect(unused).not.toHaveBeenCalled();
  expect(locate).toHaveBeenCalledWith(
    expect.objectContaining({ getCurrentPosition: expect.any(Function) }),
  );
});

it('skips lookup after permission is denied', async () => {
  jest.mocked(requestForegroundPermissionsAsync).mockResolvedValue({
    granted: false,
    canAskAgain: false,
    expires: 'never',
    status: 'denied',
  } as Awaited<ReturnType<typeof requestForegroundPermissionsAsync>>);
  await expect(clientLocation(true)).resolves.toBeNull();
  expect(locate).not.toHaveBeenCalled();
});

it('skips lookup when the permission check fails', async () => {
  jest.mocked(getForegroundPermissionsAsync).mockRejectedValue(new Error('Unavailable'));
  await expect(clientLocation(false)).resolves.toBeNull();
  expect(locate).not.toHaveBeenCalled();
});
