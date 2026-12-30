import { afterEach, expect, it, jest } from '@jest/globals';
import { getForegroundPermissionsAsync, requestForegroundPermissionsAsync } from 'expo-location';
import { clientLocation } from '../src/clientLocation.native';
import { locate } from '../src/location';

jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
}));
jest.mock('../src/location', () => ({ locate: jest.fn() }));

type Permission = Awaited<ReturnType<typeof requestForegroundPermissionsAsync>>;
const denied = {
  granted: false,
  canAskAgain: false,
  expires: 'never',
  status: 'denied',
} as Permission;

afterEach(() => {
  jest.useRealTimers();
  jest.resetAllMocks();
});

it('shares a denial between rapid taps and clears the pending prompt for retry', async () => {
  const request = jest.mocked(requestForegroundPermissionsAsync).mockResolvedValue(denied);
  await expect(Promise.all([clientLocation(true), clientLocation(true)])).resolves.toEqual([
    null,
    null,
  ]);
  expect(request).toHaveBeenCalledTimes(1);
  await expect(clientLocation(true)).resolves.toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
  expect(locate).not.toHaveBeenCalled();
});

it('does not prompt or locate on a silent check without explicit consent', async () => {
  jest
    .mocked(getForegroundPermissionsAsync)
    .mockResolvedValueOnce(denied)
    .mockResolvedValueOnce({} as Permission);
  await expect(clientLocation(false)).resolves.toBeNull();
  await expect(clientLocation(false)).resolves.toBeNull();
  expect(requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(locate).not.toHaveBeenCalled();
});

it('ignores a late grant after timeout and respects a subsequent denial', async () => {
  jest.useFakeTimers();
  let resolve!: (permission: Permission) => void;
  const pending = new Promise<Permission>((done) => {
    resolve = done;
  });
  jest
    .mocked(requestForegroundPermissionsAsync)
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(denied);
  const expired = clientLocation(true);
  await jest.advanceTimersByTimeAsync(30000);
  await expect(expired).resolves.toBeNull();
  resolve({ granted: true } as Permission);
  await expect(clientLocation(true)).resolves.toBeNull();
  expect(requestForegroundPermissionsAsync).toHaveBeenCalledTimes(2);
  expect(locate).not.toHaveBeenCalled();
});
