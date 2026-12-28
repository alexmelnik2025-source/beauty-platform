import { afterEach, expect, it, vi } from 'vitest';
import { clientLocation as web } from '../src/clientLocation';
import { clientLocation as native } from '../src/clientLocation.native';
import { waitlistPhone } from '../src/waitlist';

const { request, check, position } = vi.hoisted(() => ({
  request: vi.fn(),
  check: vi.fn(),
  position: vi.fn(),
}));

vi.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: request,
  getForegroundPermissionsAsync: check,
  getCurrentPositionAsync: position,
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each(['+44 (0)20 7946 0123', '0044 (0)20 7946 0123', '020 7946 0123'])(
  'uses the same London number for %s',
  (phone) => {
    expect(waitlistPhone(phone, 'Europe/London')).toBe('+442079460123');
  },
);

it('keeps the significant zero of a Rome number', () => {
  expect(waitlistPhone('+39 (06) 12345678', 'Europe/London')).toBe('+390612345678');
});

it('shares a native permission prompt and retries after denial and network failure', async () => {
  request.mockResolvedValueOnce({ granted: false }).mockResolvedValue({ granted: true });
  expect(await Promise.all([native(true), native(true)])).toEqual([null, null]);
  expect(request).toHaveBeenCalledTimes(1);
  expect(position).not.toHaveBeenCalled();
  const coords = { latitude: 52, longitude: 21 };
  position.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ coords });
  await expect(native(true)).resolves.toBeNull();
  await expect(native(true)).resolves.toEqual(coords);
});

it.each(['web', 'native'] as const)(
  'releases a stalled %s permission check and ignores late grants',
  async (platform) => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', {
      permissions: { query: check },
      geolocation: { getCurrentPosition: position },
    });
    const lookup = platform === 'web' ? web : native;
    let grant!: () => void;
    check.mockReturnValueOnce(
      new Promise((resolve) => {
        grant = () => resolve({ granted: true, state: 'granted' });
      }),
    );
    const result = vi.fn();
    const first = lookup(false).then(result);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(result).toHaveBeenCalledExactlyOnceWith(null);
    grant();
    await first;
    check.mockResolvedValueOnce({ granted: false, state: 'denied' });
    await expect(lookup(false)).resolves.toBeNull();
    expect(check).toHaveBeenCalledTimes(2);
    expect(position).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  },
);

it('handles an empty asynchronous position response without throwing', async () => {
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: position } });
  const lookup = web(true);
  position.mock.calls[0]![0](null);
  await expect(lookup).resolves.toBeNull();
});
