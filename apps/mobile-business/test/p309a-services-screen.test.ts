import { createElement, Fragment, useEffect, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi, type ServiceList } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ServicesScreen } from '../src/screens/ServicesScreen';
import { Button } from '../src/ui';

vi.mock('../src/screens/ProfilePhotos', () => ({ ServiceImage: () => null }));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: vi.fn() },
  FlatList: ({
    ListHeaderComponent,
    data,
    renderItem,
  }: {
    ListHeaderComponent: ReactNode;
    data: unknown[];
    renderItem: (row: { item: unknown }) => ReactNode;
  }) =>
    createElement(Fragment, null, ListHeaderComponent, ...data.map((item) => renderItem({ item }))),
}));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return {
    ...react,
    useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
    useState: vi.fn(react.useState),
    useEffect: vi.fn(react.useEffect),
  };
});
vi.mock('../src/ui', async (original) => {
  const ui = await original<typeof import('../src/ui')>();
  return { ...ui, Button: vi.fn(ui.Button) };
});
vi.mock('../src/formDrafts', () => ({
  useFormDraft: (key: string, initial: unknown) => [
    key === 'services.edit' ? { id: 's', fields: { name: 'New name' }, rates: {} } : initial,
    vi.fn(),
    vi.fn(),
  ],
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const service: ServiceList[number] = {
  id: 's',
  name: 'Massage',
  locationId: 'loc',
  description: null,
  version: 1,
  durationMinutes: 45,
  bufferMinutes: 0,
  priceGrosze: 9050,
  active: true,
  categoryId: null,
  color: null,
  wishPhotos: false,
  staffIds: [],
  sortOrder: 1,
  createdAt: '2026-01-01T10:00:00Z',
  updatedAt: '2026-01-01T10:00:00Z',
};

it.each([true, false])(
  'shows a save conflict once after refresh (service removed: %s)',
  async (removed) => {
    const t = DICTIONARIES.ru;
    const api = {
      services: vi
        .fn()
        .mockResolvedValueOnce([service])
        .mockResolvedValue(removed ? [] : [service]),
      serviceCategories: async () => [],
      staff: async () => [],
      staffPrices: async () => ({ prices: [], durations: [] }),
      updateService: vi.fn().mockRejectedValue(new ApiError(409, 'Conflict', 'VERSION_CONFLICT')),
    };
    const salon = {
      orgId: 'org',
      orgName: 'Org',
      locationId: 'loc',
      locationName: 'Salon',
      role: 'owner' as const,
      city: 'Warsaw',
      currency: 'PLN',
    };
    // Preserve screen state across static renders and run the initial catalog reads.
    const slots: unknown[] = [];
    let mount = true;
    function Screen() {
      let index = 0;
      vi.mocked(useState).mockImplementation((initial?: unknown) => {
        const i = index++;
        if (mount) slots[i] = typeof initial === 'function' ? initial() : initial;
        return [
          slots[i],
          (next: unknown) => {
            slots[i] = typeof next === 'function' ? next(slots[i]) : next;
          },
        ];
      });
      vi.mocked(useEffect).mockImplementation((effect) => {
        if (mount) effect();
      });
      try {
        return ServicesScreen({
          api: api as unknown as BusinessApi,
          salon,
          t,
          locale: 'ru',
          onBack: vi.fn(),
        });
      } finally {
        mount = false;
        vi.mocked(useState).mockReset();
        vi.mocked(useEffect).mockReset();
      }
    }
    async function render() {
      await new Promise<void>((resolve) => setImmediate(resolve));
      vi.mocked(Button).mockClear();
      return renderToStaticMarkup(createElement(Screen));
    }
    await render();
    await render();
    vi.mocked(Button)
      .mock.calls.find(([p]) => p.label === t.services.save)![0]
      .onPress();
    const html = await render();
    expect(api.updateService).toHaveBeenCalledOnce();
    expect(api.services).toHaveBeenCalledTimes(2);
    expect(html.split(t.services.conflict)).toHaveLength(2);
  },
);
