import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement, type ReactNode } from 'react';
import type { BusinessApi, ServiceList } from '../src/api';
import * as fields from '../src/formFields';
import { fill } from '../src/i18n';
import { pl as t } from '../src/locales/pl';
import { ServicesScreen } from '../src/screens/ServicesScreen';
import * as ui from '../src/ui';

jest.mock('../src/screens/ProfilePhotos', () => ({ ServiceImage: () => null }));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  FlatList: ({
    ListHeaderComponent,
    ListFooterComponent,
    data,
    renderItem,
  }: {
    ListHeaderComponent: ReactNode;
    ListFooterComponent: ReactNode;
    data: unknown[];
    renderItem: (row: { item: unknown }) => ReactNode;
  }) =>
    createElement(
      React.Fragment,
      null,
      ListHeaderComponent,
      ListFooterComponent,
      ...data.map((item) => renderItem({ item })),
    ),
}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const u = t.services;
const service: ServiceList[number] = {
  name: 'Masaż',
  description: null,
  durationMinutes: 45,
  bufferMinutes: 0,
  priceGrosze: 9050,
  active: true,
  categoryId: null,
  color: null,
  wishPhotos: false,
  staffIds: [],
  id: 's',
  locationId: 'loc',
  version: 1,
  sortOrder: 1,
  createdAt: '2026-01-01T10:00:00Z',
  updatedAt: '2026-01-01T10:00:00Z',
};
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
afterEach(() => {
  jest.restoreAllMocks();
});

function screen(initial: ServiceList = [service]) {
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    role: 'owner' as const,
    currency: 'PLN',
    city: 'Łódź',
    orgName: 'Studio',
    locationName: 'Studio',
  };
  const api = {
    services: jest.fn<BusinessApi['services']>(async () => initial),
    serviceCategories: jest.fn(async () => []),
    staff: jest.fn(async () => []),
    staffPrices: jest.fn<BusinessApi['staffPrices']>(async () => ({ prices: [], durations: [] })),
    createService: jest.fn<BusinessApi['createService']>(),
    updateService: jest.fn<BusinessApi['updateService']>(),
  };
  const cleanups: (() => void)[] = [];
  const afterLeave = jest.fn();
  let left = false;
  const controls = jest.spyOn(ui, 'Pressable');
  const buttons = jest.spyOn(ui, 'Button');
  const inputs = jest.spyOn(fields, 'FormField');

  // Static rendering has no mount phase. Keep the screen's state and refs between
  // actions and run its initial reads once. Children use the regular React hooks.
  const slots: unknown[] = [];
  let mounting = true;
  function Screen() {
    let cursor = 0;
    function state(initial?: unknown): [unknown, (next: unknown) => void] {
      const index = cursor++;
      if (mounting) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [
        slots[index],
        (next) => {
          if (left) afterLeave();
          slots[index] = typeof next === 'function' ? next(slots[index]) : next;
        },
      ];
    }
    const hooks = [
      jest.spyOn(React, 'useState').mockImplementation(state),
      jest
        .spyOn(React, 'useRef')
        .mockImplementation((current) => state({ current })[0] as React.RefObject<unknown>),
      jest.spyOn(React, 'useSyncExternalStore').mockImplementation((_, read) => read()),
      jest.spyOn(React, 'useEffect').mockImplementation((effect) => {
        if (mounting) {
          const cleanup = effect();
          if (cleanup) cleanups.push(cleanup);
        }
      }),
    ];
    try {
      return ServicesScreen({
        api: api as unknown as BusinessApi,
        salon,
        t,
        locale: 'pl',
        onBack: jest.fn(),
      });
    } finally {
      mounting = false;
      hooks.forEach((hook) => hook.mockRestore());
    }
  }
  function render() {
    controls.mockClear();
    buttons.mockClear();
    inputs.mockClear();
    return renderToStaticMarkup(createElement(Screen));
  }
  function field(label: string) {
    return inputs.mock.calls.find(([p]) => p.accessibilityLabel === label)![0];
  }
  const button = (label: string) => buttons.mock.calls.find(([p]) => p.label === label)![0];
  const row = (name: string) =>
    controls.mock.calls.find(([p]) => p.accessibilityLabel === name)![0];
  async function press(label: string) {
    const action = button(label);
    expect(action.disabled || action.busy).toBeFalsy();
    action.onPress();
    await settle();
    return render();
  }
  async function load() {
    render();
    await settle();
    return render();
  }
  function expand(name = service.name) {
    row(name).onPress!({} as never);
    render();
  }
  async function rename(name: string) {
    await load();
    expand();
    await press(u.edit);
    field(u.name).onChangeText!(name);
    render();
  }
  function leave() {
    left = true;
    cleanups.forEach((cleanup) => cleanup());
  }
  return { api, render, load, button, row, field, press, expand, rename, leave, afterLeave };
}

it('offers templates for the first service and fills the chosen name without saving', async () => {
  const view = screen([]);
  expect(await view.load()).toContain(u.none);
  expect(await view.press(u.addService)).toContain(u.templateLabel);
  await view.press(u.beardName);
  expect(view.field(u.name).value).toBe(u.beardName);
  await view.press(u.haircutName);
  expect(view.field(u.name).value).toBe(u.haircutName);
  expect(await view.press(u.cancel)).toContain(u.none);
  expect(view.api.createService).not.toHaveBeenCalled();
});

it('wraps a long service row and keeps its full accessible name at 320px and 200% font', async () => {
  const name = 'Strzyżenie z konsultacją i pielęgnacją włosów '.repeat(2).trim();
  const view = screen([{ ...service, name }]);
  expect(await view.load()).toContain('>' + name + '<');
  expect(view.row(name)).toMatchObject({
    accessibilityRole: 'button',
    accessibilityState: { expanded: false },
    accessibilityHint: expect.stringContaining(u.nobody),
    style: expect.objectContaining({ flexWrap: 'wrap' }),
  });
  view.expand(name);
  expect(view.row(name).accessibilityState?.expanded).toBe(true);
  expect(view.button(u.edit).a11yLabel).toBe(u.edit + ': ' + name);
});

it('warns only on the affected row when a service arrives without staff IDs', async () => {
  const incomplete: Partial<ServiceList[number]> = { ...service };
  delete incomplete.staffIds;
  const assigned = { ...service, id: 'other', name: 'Peeling', staffIds: ['staff'] };
  const view = screen([incomplete as ServiceList[number], assigned]);
  const html = await view.load();
  expect(html).toContain(u.nobody);
  expect(view.row(service.name).accessibilityHint).toContain(u.nobody);
  expect(view.row(assigned.name).accessibilityHint).not.toContain(u.nobody);
});

it('keeps the catalogue readable but locks edits until missing rates alone are retried', async () => {
  const view = screen();
  view.api.staffPrices.mockRejectedValueOnce(new Error('offline'));
  expect(await view.load()).toContain(t.error.network);
  view.expand();
  expect(view.button(u.edit).disabled).toBe(true);
  expect(view.button(u.duplicate).disabled).toBe(true);
  expect(view.button(u.addService).disabled).toBe(false);
  expect(await view.press(t.day.refresh)).not.toContain(t.error.network);
  expect(view.button(u.edit).disabled).toBe(false);
  expect(view.api.staffPrices).toHaveBeenCalledTimes(2);
  for (const read of [view.api.services, view.api.serviceCategories, view.api.staff]) {
    expect(read).toHaveBeenCalledTimes(1);
  }
});

it('retains the rename after a failed save and retries with the refreshed version', async () => {
  const view = screen();
  const name = 'Masaż twarzy';
  await view.rename(name);
  view.api.services.mockResolvedValueOnce([{ ...service, version: 2, durationMinutes: 60 }]);
  view.api.updateService
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ...service, name, version: 3, durationMinutes: 60 });
  expect(await view.press(u.save)).toContain(t.error.network);
  expect(view.field(u.name).value).toBe(name);
  expect(view.field(u.duration).value).toBe('60');
  const html = await view.press(u.save);
  expect(view.api.updateService.mock.calls).toEqual([
    ['org', 'loc', 's', { version: 1, name }],
    ['org', 'loc', 's', { version: 2, name }],
  ]);
  expect(html).not.toContain(t.error.network);
  expect(html).toContain(fill(u.saved, { name }));
  expect(view.row(name).accessibilityHint).toContain('1 ' + u.units.h);
});

it('sends one update for two save taps before the edit form rerenders', async () => {
  const view = screen();
  const name = 'Masaż dłoni';
  await view.rename(name);
  view.api.updateService.mockResolvedValueOnce({ ...service, name, version: 2 });
  const save = view.button(u.save);
  save.onPress();
  save.onPress();
  await settle();
  expect(view.api.updateService).toHaveBeenCalledTimes(1);
  expect(view.render()).toContain(fill(u.saved, { name }));
});

it('aborts pending services and ignores a late reply after leaving the screen', async () => {
  const view = screen();
  let finish!: (rows: ServiceList) => void;
  view.api.services.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  expect(await view.load()).toContain(t.loading);
  const signal = view.api.services.mock.calls[0]![2];
  expect(signal?.aborted).toBe(false);
  view.leave();
  expect(signal?.aborted).toBe(true);
  finish([service]);
  await settle();
  expect(view.afterLeave).not.toHaveBeenCalled();
});
