import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement, type ReactNode } from 'react';
import { ApiError, type BusinessApi, type ServiceList } from '../src/api';
import * as fields from '../src/formFields';
import { fill } from '../src/i18n';
import { pl as t } from '../src/locales/pl';
import { ServicesScreen } from '../src/screens/ServicesScreen';
import * as ui from '../src/ui';

jest.mock('../src/screens/ProfilePhotos', () => ({ ServiceImage: () => null }));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: jest.fn() },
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
    serviceCategories: jest.fn<BusinessApi['serviceCategories']>(async () => []),
    renameServiceCategory: jest.fn<BusinessApi['renameServiceCategory']>(),
    staff: jest.fn(async (): Promise<{ id: string; displayName: string; active: boolean }[]> => []),
    staffPrices: jest.fn(async () => ({ prices: [], durations: [] })),
    createService: jest.fn<BusinessApi['createService']>(async () => saved),
    createServiceCategory: jest.fn<BusinessApi['createServiceCategory']>(),
  };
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
  return {
    api,
    load,
    press,
    field,
    change,
    draft,
    controls,
  };
}

const category = { id: 'spa', name: 'Spa', sortOrder: 0, version: 1 };
const invalidName = new ApiError(422, 'invalid', 'VALIDATION_ERROR', [
  { path: 'name', message: 'invalid' },
]);

it('keeps uncategorized selected when no categories exist', async () => {
  const s = screen();
  await s.draft();
  const radios = s.controls.mock.calls
    .map(([p]) => p)
    .filter((p) => p.accessibilityRole === 'radio');
  expect(radios).toMatchObject([
    { accessibilityLabel: u.other, accessibilityState: { checked: true } },
  ]);
  await s.press(u.save);
  expect(s.api.createService.mock.calls[0]?.[2]).toMatchObject({ categoryId: null });
});

it('keeps empty categories selectable and bounds long labels at 320px and 200% font', async () => {
  const name = 'Długi zabieg '.repeat(7).trim();
  const empty = { ...category, name: 'Pusta kategoria '.repeat(3).trim() };
  const s = screen([{ ...saved, name }]);
  s.api.serviceCategories.mockResolvedValue([empty]);
  const html = await s.load();
  expect(html).not.toContain(empty.name);
  const props = (label: string) =>
    s.controls.mock.calls.find(([p]) => p.accessibilityLabel === label)![0];
  expect(props(name).style).toMatchObject({ flexWrap: 'wrap', minHeight: 44 });
  await s.press(u.addService);
  const chip = props(empty.name);
  expect(chip.accessibilityState?.checked).toBe(true);
  expect(chip.style).toEqual(
    expect.arrayContaining([expect.objectContaining({ maxWidth: '100%', minHeight: 44 })]),
  );
});

it('keeps the inline category error separate from the service name and saves once on retry', async () => {
  const s = screen();
  await s.draft();
  await s.press(u.newCategory);
  s.change(u.categoryNameLabel, 'Bad');
  s.api.createServiceCategory.mockRejectedValueOnce(invalidName).mockResolvedValueOnce(category);
  await s.press(u.save);
  expect(s.field(u.categoryNameLabel).error).toBe(u.problem.category);
  expect(s.field(u.name).error).toBeUndefined();
  expect(s.api.createService).not.toHaveBeenCalled();
  s.change(u.categoryNameLabel, category.name);
  expect(s.field(u.categoryNameLabel).error).toBeUndefined();
  await Promise.all([s.press(u.save), s.press(u.save)]);
  expect(s.api.createServiceCategory).toHaveBeenCalledTimes(2);
  expect(s.api.createService).toHaveBeenCalledTimes(1);
  expect(s.api.createService.mock.calls[0]?.[2]).toMatchObject({
    categoryId: category.id,
    name: body.name,
  });
});

it.each([true, false])(
  'shows server validation on the category input (rename: %s)',
  async (rename) => {
    const s = screen([{ ...saved, categoryId: category.id }]);
    s.api.serviceCategories.mockResolvedValue([category]);
    s.api.renameServiceCategory.mockRejectedValue(invalidName);
    s.api.createServiceCategory.mockRejectedValue(invalidName);
    await s.load();
    await s.press(t.navigation.serviceCategories + ' ▸');
    if (rename) await s.press(u.edit);
    const label = rename ? u.categoryNameLabel : u.newCategory;
    s.change(label, 'Bad');
    const html = await s.press(rename ? u.save : u.addCategory);
    expect(s.field(label).error).toBe(u.problem.category);
    expect(html).toContain('aria-invalid="true"');
    s.change(label, 'Good');
    expect(s.field(label).error).toBeUndefined();
  },
);
