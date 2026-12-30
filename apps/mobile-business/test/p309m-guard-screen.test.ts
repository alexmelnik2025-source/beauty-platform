import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { GuardScreen } from '../src/screens/GuardScreen';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  FlatList: () => null,
  BackHandler: { addEventListener: vi.fn() },
}));
const updates = vi.hoisted(() => vi.fn());
// Run mount effects and record what the screen publishes after each read.
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (effect: () => void) => effect(),
  useState: (initial: unknown) => [typeof initial === 'function' ? initial() : initial, updates],
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const settings = {
  enabled: true,
  maxChanges: 3,
  windowHours: 48,
  lateCancelMinutes: null,
  maxNoShows: null,
  action: 'approval' as const,
  version: 1,
};
const clients = { enabled: true, action: 'approval' as const, currency: 'PLN', items: [] };

it.each([
  ['settings', { ...settings, enabled: undefined }],
  ['settings', { ...settings, maxChanges: undefined }],
  ['clients', { currency: 'PLN' }],
  ['clients', { ...clients, items: [{ customerId: 'one', name: 'Jan' }] }],
] as const)('rejects incomplete %s and allows a fresh read (%#)', async (part, incomplete) => {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const rules = vi.spyOn(api, 'guardSettings').mockResolvedValue(settings);
  const list = vi.spyOn(api, 'guardedClients').mockResolvedValue(clients);
  const request = part === 'settings' ? rules : list;
  request.mockResolvedValueOnce(incomplete as never);
  const salon = {
    orgId: 'org',
    orgName: 'Studio',
    locationId: 'loc',
    locationName: 'Studio',
    role: 'manager' as const,
    city: 'Warsaw',
    currency: 'PLN',
  };
  async function mount() {
    updates.mockClear();
    renderToStaticMarkup(
      createElement(GuardScreen, { api, salon, t: DICTIONARIES.ru, locale: 'ru', onBack: vi.fn() }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  await mount();
  expect(updates).not.toHaveBeenCalledWith(incomplete);
  expect(updates).toHaveBeenCalledWith([part]);
  await mount();
  expect(request).toHaveBeenCalledTimes(2);
  expect(updates).toHaveBeenCalledWith(settings);
  expect(updates).toHaveBeenCalledWith(clients);
});
