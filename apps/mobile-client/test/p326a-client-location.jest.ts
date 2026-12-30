import { afterEach, expect, it, jest } from '@jest/globals';
import { clientLocation } from '../src/clientLocation';

const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

function install(state: string) {
  const getCurrentPosition =
    jest.fn<(ok: (position: unknown) => void, fail: (error: unknown) => void) => void>();
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { permissions: { query: async () => ({ state }) }, geolocation: { getCurrentPosition } },
  });
  return getCurrentPosition;
}

afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'navigator', original);
  else Reflect.deleteProperty(globalThis, 'navigator');
});

it('skips denied background access and allows a fresh attempt after an explicit refusal', async () => {
  const lookup = install('denied')
    .mockImplementationOnce((_, fail) => fail({ code: 1 }))
    .mockImplementationOnce((ok) => ok({ coords: { latitude: 0, longitude: 0 } }));
  await expect(clientLocation(false)).resolves.toBeNull();
  expect(lookup).not.toHaveBeenCalled();
  await expect(clientLocation(true)).resolves.toBeNull();
  await expect(clientLocation(true)).resolves.toEqual({ latitude: 0, longitude: 0 });
});

it.each([
  null,
  {},
  { latitude: 0 },
  { latitude: null, longitude: 0 },
  { latitude: 52, longitude: '' },
])('returns no place for empty or incomplete coordinates %j despite a grant', async (coords) => {
  const lookup = install('granted').mockImplementation((ok) => ok({ coords }));
  await expect(clientLocation(false)).resolves.toBeNull();
  expect(lookup).toHaveBeenCalledTimes(1);
});
