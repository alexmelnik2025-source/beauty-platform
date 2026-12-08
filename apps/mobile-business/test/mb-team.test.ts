import { createElement, type ComponentProps, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { pl } from '../src/locales/pl';
import { TeamScreen } from '../src/screens/TeamScreen';
import type { Button } from '../src/ui';

const buttons = vi.hoisted(() => vi.fn((_props: ComponentProps<typeof Button>) => null));
vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/ui', async (original) => ({
  ...(await original<typeof import('../src/ui')>()),
  Button: buttons,
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(['cancel', 'send'] as const)(
  'clears only the finished invitation draft on %s',
  async (action) => {
    const store = createDraftStore();
    const api = new BusinessApi('http://localhost', { get: vi.fn(), set: vi.fn() });
    vi.spyOn(api, 'invite').mockResolvedValue({} as Awaited<ReturnType<typeof api.invite>>);
    for (const method of ['staff', 'members', 'invitations'] as const)
      vi.spyOn(api, method).mockResolvedValue([]);
    for (const [field, value] of Object.entries({
      form: { staffMemberId: null, name: null },
      email: 'mb@example.test',
      phone: '+48600100200',
      role: 'manager',
    }))
      store.set('team.' + field, null, value);
    store.set('other', '', 'keep');
    buttons.mockClear();
    const screen = createElement(TeamScreen, {
      api,
      t: pl,
      locale: 'pl',
      timeZone: 'Europe/Warsaw',
      onBack: vi.fn(),
      onOpenHours: vi.fn(),
      salon: {
        orgId: 'org',
        orgName: 'Org',
        locationId: 'loc',
        locationName: 'Studio',
        city: 'Warszawa',
        currency: 'PLN',
        role: 'owner',
      },
    });
    renderToStaticMarkup(createElement(FormDrafts, { store, children: screen }));
    await buttons.mock.calls.find(([props]) => props.label === pl.team[action])![0].onPress();
    expect([...store.snapshot().keys()]).toEqual(['other']);
    expect(api.invite).toHaveBeenCalledTimes(action === 'send' ? 1 : 0);
  },
);
