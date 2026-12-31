import { act, createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type MyWaitlist } from '../src/api';
import { BusinessNetwork } from '../src/network';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { readMyWaitlist, useWaitingCount } from '../src/waitingCount';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
afterEach(() => vi.unstubAllGlobals());

const salon: SalonChoice = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'a',
  locationName: 'A',
  city: 'Warsaw',
  currency: 'PLN',
  role: 'owner',
};
it.each([null, {}, { items: [null] }, { items: [{ id: '   ' }] }, { items: [{ id: 42 }] }])(
  'rejects unusable waitlist data %j',
  async (value) => {
    const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
    vi.spyOn(api, 'myWaitlist').mockResolvedValueOnce(value as MyWaitlist);
    await expect(
      readMyWaitlist(api, { ...salon }, new AbortController().signal),
    ).rejects.toBeInstanceOf(ApiError);
  },
);

it('refreshes the menu count once on reconnect and ignores a late reply after leaving', async () => {
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const network = new BusinessNetwork();
  const late = Promise.withResolvers<MyWaitlist>();
  const load = vi
    .spyOn(api, 'myWaitlist')
    .mockImplementationOnce((_org, _location, signal) =>
      network.send(
        async () => {
          throw new TypeError();
        },
        true,
        signal,
        '/waitlist',
      ),
    )
    .mockResolvedValueOnce({ items: [{ id: '1' }, { id: '2' }] } as MyWaitlist)
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce({ items: [] });
  let badge = -1;
  function Menu({ choice }: { choice: SalonChoice }) {
    badge = useWaitingCount(api, choice, true);
    return null;
  }
  const show = (choice: SalonChoice) =>
    act(async () => root.render(createElement(Menu, { choice })));
  const other = { ...salon, locationId: 'b' };
  try {
    await show(salon);
    expect(badge).toBe(0);
    const retry = network.snapshot()!.retry!;
    await act(async () => {
      retry();
      network.reconnect();
      retry();
    });
    expect(load).toHaveBeenCalledTimes(2);
    expect(badge).toBe(2);
    await show(other);
    expect(badge).toBe(0);
    await show(salon);
    await act(async () => late.resolve({ items: [{ id: 'late' }] } as MyWaitlist));
    expect(badge).toBe(2);
    await show(other);
    expect(load).toHaveBeenCalledTimes(4);
    expect(badge).toBe(0);
  } finally {
    act(() => root.unmount());
  }
});
