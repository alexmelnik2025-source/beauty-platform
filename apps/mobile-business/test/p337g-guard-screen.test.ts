import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type GuardedClients } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { GuardScreen } from '../src/screens/GuardScreen';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  FlatList: () => null,
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
}));
const updates = vi.hoisted(() => vi.fn());
const cleanups: (() => void)[] = [];
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (effect: () => void | (() => void)) => {
    const cleanup = effect();
    if (cleanup) cleanups.push(cleanup);
  },
  useState: (initial: unknown) => [typeof initial === 'function' ? initial() : initial, updates],
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
function unmount() {
  for (const cleanup of cleanups.splice(0)) cleanup();
}

it.each(['unmount', 'denial'])('ignores a late guard list after %s', async (reason) => {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const salon = {
    orgId: 'org',
    orgName: 'Studio',
    locationId: reason,
    locationName: 'Studio',
    role: 'staff' as const,
    city: 'Warsaw',
    currency: 'PLN',
  };
  let respond!: (clients: GuardedClients) => void;
  const delayed = new Promise<GuardedClients>((resolve) => {
    respond = resolve;
  });
  const read = vi.spyOn(api, 'guardedClients').mockReturnValue(delayed);
  const settings = vi.spyOn(api, 'guardSettings');
  if (reason === 'denial') settings.mockRejectedValue(new ApiError(403, 'Forbidden'));
  else
    settings.mockResolvedValue({
      enabled: true,
      maxChanges: 3,
      windowHours: 48,
      lateCancelMinutes: null,
      maxNoShows: null,
      action: 'approval',
      version: 1,
    });
  updates.mockClear();
  renderToStaticMarkup(
    createElement(GuardScreen, { api, salon, t: DICTIONARIES.ru, locale: 'ru', onBack: vi.fn() }),
  );
  await settle();
  expect(read).toHaveBeenCalledOnce();
  if (reason === 'unmount') unmount();
  else expect(updates).toHaveBeenCalledWith(true);
  updates.mockClear();
  respond({ enabled: true, action: 'approval', currency: 'PLN', items: [] });
  await settle();
  expect(updates).not.toHaveBeenCalled();
  unmount();
});
