import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement, type ReactNode } from 'react';
import { ApiError, type BusinessApi, type ServiceList } from '../src/api';
import * as fields from '../src/formFields';
import { ru } from '../src/locales/ru';
import { fill } from '../src/i18n';
import { pl as t } from '../src/locales/pl';
import { ServicesScreen } from '../src/screens/ServicesScreen';
import * as ui from '../src/ui';

jest.mock('../src/screens/ProfilePhotos', () => ({ ServiceImage: () => null }));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: jest.fn() },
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
const price = fill(u.price, { currency: 'zł' });
const body = {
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
};
const saved: ServiceList[number] = {
  ...body,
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

function screen(initial: ServiceList = []) {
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
    services: jest.fn(async () => initial),
    serviceCategories: jest.fn(async () => []),
    staff: jest.fn(async (): Promise<{ id: string; displayName: string; active: boolean }[]> => []),
    staffPrices: jest.fn(async () => ({ prices: [], durations: [] })),
    createService: jest.fn<BusinessApi['createService']>(async () => saved),
    createServiceCategory: jest.fn<BusinessApi['createServiceCategory']>(),
  };
  const controls = jest.spyOn(ui, 'Pressable');
  let words = t;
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
        if (mounting) effect();
      }),
    ];
    try {
      return ServicesScreen({
        api: api as unknown as BusinessApi,
        salon,
        t: words,
        locale: words === ru ? 'ru' : 'pl',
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
  async function press(label: string) {
    const button = buttons.mock.calls.find(([p]) => p.label === label)![0];
    expect(button.disabled || button.busy).toBeFalsy();
    button.onPress();
    await settle();
    return render();
  }
  const change = (label: string, value: string) => {
    field(label).onChangeText!(value);
    return render();
  };
  async function load() {
    const loading = render();
    expect(loading).toContain(t.loading);
    expect(loading).not.toContain(u.none);
    await settle();
    return render();
  }
  async function draft() {
    await load();
    await press(u.addService);
    change(u.name, ' Masaż ');
    change(price, '90,50');
    change(u.duration, '45');
  }
  function expand() {
    const row = controls.mock.calls.find(([p]) => p.accessibilityLabel === saved.name)![0];
    row.onPress!({} as never);
    return render();
  }
  return {
    api,
    load,
    press,
    field,
    change,
    draft,
    expand,
    switchToRussian() {
      words = ru;
      return render();
    },
  };
}

it('lists the salon services and filters out disabled rows', async () => {
  const s = screen([saved, { ...saved, id: 'b', name: 'Broda', active: false, sortOrder: 2 }]);
  const list = await s.load();
  expect(list).toContain(saved.name);
  expect(list).toContain('Broda');
  expect(list).not.toContain(u.none);
  const active = await s.press(t.navigation.active);
  expect(active).toContain(saved.name);
  expect(active).not.toContain('Broda');
});

it('offers the first service only after an empty catalogue loads', async () => {
  const s = screen();
  expect(await s.load()).toContain(u.none);
  expect(await s.press(u.addService)).toContain(u.templateLabel);
});

it('keeps validation on the offending field until corrected and blocks writes', async () => {
  const s = screen();
  await s.load();
  await s.press(u.addService);
  for (const [label, message, value] of [
    [u.name, u.problem.name, 'Masaż'],
    [price, u.problem.price, '90,50'],
  ] as const) {
    expect(await s.press(u.save)).toContain(message);
    expect(s.field(label).error).toBe(message);
    expect(s.change(label, value)).not.toContain(message);
  }
  expect(s.api.createService).not.toHaveBeenCalled();
});

it('maps a server duration error to the duration input without losing the price', async () => {
  const s = screen();
  await s.draft();
  s.api.createService.mockRejectedValueOnce(
    new ApiError(422, 'invalid', 'VALIDATION_ERROR', [
      { path: 'durationMinutes', message: 'invalid' },
    ]),
  );
  await s.press(u.save);
  expect(s.field(u.duration).error).toBe(u.problem.duration);
  expect(s.field(price).value).toBe('90,50');
  expect(s.field(price).error).toBeUndefined();
});

it('saves normalized values and reloads the list with the new service', async () => {
  const s = screen();
  await s.draft();
  s.api.services.mockResolvedValue([saved]);
  const list = await s.press(u.save);
  expect(s.api.createService).toHaveBeenCalledWith('org', 'loc', body, expect.any(String));
  expect(s.api.createService).toHaveBeenCalledTimes(1);
  expect(list).toContain(fill(u.copied, { name: saved.name }));
  expect(list).toContain('aria-label="Masaż"');
  expect(list).not.toContain(u.none);
});

it('retries a disconnected read without showing an empty list or reloading staff', async () => {
  const s = screen([saved]);
  s.api.services.mockRejectedValueOnce(new TypeError('offline'));
  const failed = await s.load();
  expect(failed).toContain(t.error.network);
  expect(failed).not.toContain(u.none);
  const list = await s.press(t.day.refresh);
  expect(list).toContain(saved.name);
  expect(list).not.toContain(t.error.network);
  expect(s.api.staff).toHaveBeenCalledTimes(1);
});

it('keeps the draft after a lost reply and reconciles the saved row without a second create', async () => {
  const s = screen();
  await s.draft();
  s.api.createService.mockRejectedValueOnce(new TypeError('offline'));
  expect(await s.press(u.save)).toContain(t.error.network);
  expect(s.field(price).value).toBe('90,50');
  expect(s.field(u.name).value).toBe(' Masaż ');
  s.api.services.mockResolvedValue([saved]);
  const list = await s.press(u.save);
  expect(list).toContain('aria-label="Masaż"');
  expect(list).not.toContain(t.error.network);
  expect(s.api.createService).toHaveBeenCalledTimes(1);
});

it('reuses the service key while the list is stale and starts a new key for another service', async () => {
  const s = screen();
  await s.draft();
  s.api.createService.mockRejectedValueOnce(new TypeError('offline'));
  await s.press(u.save);
  s.api.createService.mockRejectedValueOnce(new ApiError(409, 'busy', 'REQUEST_IN_PROGRESS'));
  await s.press(u.save);
  await s.press(u.save);
  await s.press(u.addService);
  s.change(u.name, 'Masaż');
  s.change(price, '90,50');
  s.change(u.duration, '45');
  await s.press(u.save);
  const [first, busy, retry, next] = s.api.createService.mock.calls;
  expect(busy).toEqual(first);
  expect(first![3]).toMatch(/^[A-Za-z0-9_-]{8,100}$/);
  expect(retry).toEqual(first);
  expect(next![3]).toBeTruthy();
  expect(next![3]).not.toBe(first![3]);
});

it('reuses the category key on a stale read and changes it for a different name', async () => {
  const s = screen();
  await s.load();
  await s.press(t.navigation.serviceCategories + ' ▸');
  s.api.createServiceCategory.mockRejectedValue(new TypeError('offline'));
  s.change(u.newCategory, 'Spa');
  await s.press(u.addCategory);
  await s.press(u.addCategory);
  s.change(u.newCategory, 'Broda');
  await s.press(u.addCategory);
  const [first, retry, next] = s.api.createServiceCategory.mock.calls;
  expect(first![3]).toMatch(/^[A-Za-z0-9_-]{8,100}$/);
  expect(retry).toEqual(first);
  expect(next![3]).toBeTruthy();
  expect(next![3]).not.toBe(first![3]);
});

it('only suggests adding the first service while Add is available', async () => {
  const s = screen();
  s.api.staff.mockRejectedValueOnce(new TypeError('offline'));
  expect(await s.load()).not.toContain(u.none);
  expect(await s.press(t.day.refresh)).toContain(u.none);
});

it('hides the first-service prompt while its form is open', async () => {
  const s = screen();
  await s.load();
  expect(await s.press(u.addService)).not.toContain(u.none);
  expect(await s.press(u.cancel)).toContain(u.none);
});

it('translates a visible validation error when the language changes', async () => {
  const s = screen();
  await s.load();
  await s.press(u.addService);
  expect(await s.press(u.save)).toContain(u.problem.name);
  s.switchToRussian();
  expect(s.field(ru.services.name).error).toBe(ru.services.problem.name);
});

it('includes inactive status in the assigned specialist checkbox label', async () => {
  const s = screen([{ ...saved, staffIds: ['a'] }]);
  s.api.staff.mockResolvedValue([{ id: 'a', displayName: 'Anna', active: false }]);
  await s.load();
  s.expand();
  const editor = await s.press(u.edit);
  expect(editor).toContain(`aria-label="Anna · ${u.inactive}"`);
});

it.each<[string, string]>([
  ['description', u.problem.description],
  ['bufferMinutes', u.problem.buffer],
])('shows server errors for inherited %s in the copy card', async (path, message) => {
  const s = screen([saved]);
  await s.load();
  s.expand();
  await s.press(u.duplicate);
  s.api.createService.mockRejectedValueOnce(
    new ApiError(422, 'invalid', 'VALIDATION_ERROR', [{ path, message: 'invalid' }]),
  );
  const copy = await s.press(u.save);
  expect(s.api.createService).toHaveBeenCalledTimes(1);
  expect(copy.includes(message)).toBe(true);
});

it('sends one create for two save taps before rendering', async () => {
  const s = screen();
  await s.draft();
  await Promise.all([s.press(u.save), s.press(u.save)]);
  expect(s.api.createService).toHaveBeenCalledTimes(1);
});
