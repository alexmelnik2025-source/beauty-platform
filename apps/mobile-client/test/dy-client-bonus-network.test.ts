import { useEffect, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type ClientAppointment, type Hold } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { selectVisitBonus, VisitBonus } from '../src/screens/booking/VisitBonus';
import { SalonTierRow } from '../src/screens/SalonTierRow';
import { VisitPointsHint } from '../src/screens/VisitScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/WishPhotosPicker', () => ({ VisitPhotos: () => null }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useId: () => 'id',
  useRef: (current: unknown) => ({ current }),
  useEffectEvent: (fn: unknown) => fn,
  useState: vi.fn(),
  useEffect: vi.fn(),
}));

const t = DICTIONARIES.pl;
const hold = { holdId: 'hold' } as Hold;
const visit = {
  id: 'a',
  status: 'confirmed',
  start: '2099-01-01T10:00:00Z',
  availableBonusGrosze: 2500,
} as ClientAppointment;
function client() {
  return new ClientApi('', { get: async () => null, set: async () => {} });
}
const props = {
  t,
  locale: 'pl' as const,
  disabled: false,
  selected: 0,
  onSelect: vi.fn(),
  onSessionEnded: vi.fn(),
};

// Run the component's effect and observe state updates without a native renderer.
const update = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(useState).mockImplementation((initial?: unknown) => [initial, update]);
});
afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});
function mount() {
  const cleanup = vi.mocked(useEffect).mock.calls.at(-1)![0]();
  return () => cleanup?.();
}

it('expires a stalled quote and ignores its late amount', async () => {
  const api = client();
  let resolve!: (quote: { availableGrosze: number }) => void;
  vi.spyOn(api, 'visitBonus').mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  VisitBonus({ ...props, api, hold });
  mount();
  await vi.advanceTimersByTimeAsync(30000);
  expect(update).toHaveBeenCalledWith(expect.any(TypeError));
  resolve({ availableGrosze: 2500 });
  await vi.advanceTimersByTimeAsync(0);
  expect(update).not.toHaveBeenCalledWith(2500);
});

it('ends an expired session on a 401 while reading the quote', async () => {
  const api = client();
  vi.spyOn(api, 'visitBonus').mockRejectedValue(new ApiError(401, 'expired'));
  VisitBonus({ ...props, api, hold });
  mount();
  await vi.advanceTimersByTimeAsync(0);
  expect(props.onSessionEnded).toHaveBeenCalledOnce();
});

it('locks two presses before render and marks the next attempt for reconciliation', async () => {
  props.onSelect.mockRejectedValueOnce(new TypeError('offline'));
  const view = VisitBonus({ ...props, api: client(), quoted: 2500 });
  const { children } = view!.props as { children: [{ props: { onPress: () => void } }] };
  const press = children[0].props.onPress;
  press();
  press();
  expect(props.onSelect).toHaveBeenCalledExactlyOnceWith(2500, false);
  await vi.advanceTimersByTimeAsync(0);
  expect(update).toHaveBeenCalledWith(t.error.network);
  press();
  expect(props.onSelect).toHaveBeenLastCalledWith(2500, true);
});

it.each([0, 2500])(
  'reconciles a lost response with %i originally reserved',
  async (reservedBonusGrosze) => {
    const api = client();
    const before = { ...visit, reservedBonusGrosze };
    const amount = reservedBonusGrosze ? 0 : 2500;
    const saved = { ...visit, reservedBonusGrosze: amount };
    const write = vi.spyOn(api, 'reserveBonus').mockReturnValue(new Promise(() => {}));
    const timeout = expect(selectVisitBonus(api, before, amount, false)).rejects.toThrow(TypeError);
    await vi.advanceTimersByTimeAsync(30000);
    await timeout;
    vi.spyOn(api, 'appointment')
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValue(saved);
    await expect(selectVisitBonus(api, before, amount, true)).rejects.toThrow('offline');
    await expect(selectVisitBonus(api, before, amount, true)).resolves.toEqual(saved);
    expect(write).toHaveBeenCalledExactlyOnceWith('a', amount);
  },
);

it('resends the original amount only if the visit is unchanged', async () => {
  const api = client();
  vi.spyOn(api, 'appointment')
    .mockResolvedValueOnce({ ...visit, availableBonusGrosze: 1000 })
    .mockResolvedValue(visit);
  const write = vi
    .spyOn(api, 'reserveBonus')
    .mockResolvedValue({ ...visit, reservedBonusGrosze: 2500 });
  await selectVisitBonus(api, visit, 2500, true);
  expect(write).not.toHaveBeenCalled();
  await selectVisitBonus(api, visit, 2500, true);
  expect(write).toHaveBeenCalledExactlyOnceWith('a', 2500);
});

for (const component of [SalonTierRow, VisitPointsHint]) {
  it.each(['cleanup', 'timeout'])(
    '%s discards late salon data in ' + component.name,
    async (reason) => {
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const api = client();
      const card = { bookingSlug: 'old', enabled: true };
      vi.spyOn(api, 'loyalty').mockReturnValue(
        pending.then(() => ({ items: [card] })) as ReturnType<ClientApi['loyalty']>,
      );
      vi.spyOn(api, 'salon').mockReturnValue(
        pending.then(() => ({ loyaltyEnabled: true })) as ReturnType<ClientApi['salon']>,
      );
      const render = () => component({ ...props, api, slug: 'old', onPress: vi.fn() });
      expect(render()).toBeNull();
      const cleanup = mount();
      update.mockClear();
      if (reason === 'cleanup') cleanup();
      else await vi.advanceTimersByTimeAsync(30000);
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(update).not.toHaveBeenCalled();
      render();
      mount();
      await vi.advanceTimersByTimeAsync(0);
      expect(update).toHaveBeenCalledWith(component === SalonTierRow ? card : true);
    },
  );
}

it('hides an unnamed salon tier just like the badge', () => {
  const card = {
    bookingSlug: 'salon',
    enabled: true,
    tier: { current: { name: '  ' }, next: null },
  };
  vi.mocked(useState).mockReturnValueOnce([card, update]);
  expect(SalonTierRow({ ...props, api: client(), slug: 'salon', onPress: vi.fn() })).toBeNull();
});
