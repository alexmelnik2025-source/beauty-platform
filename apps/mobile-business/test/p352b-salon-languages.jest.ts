import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { languageNames } from '../src/languageNames';
import { SPOKEN, type SpokenLanguage } from '../src/profile';
import { LanguageChecklist } from '../src/screens/LanguageChecklist';
import { SalonLanguagesScreen } from '../src/screens/SalonLanguagesScreen';

type NodeProps = {
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  role?: string;
  busy?: boolean;
  onPress?: () => void;
  onChangeText?: (value: string) => void;
  style?: import('react-native').StyleProp<import('react-native').ViewStyle>;
  numberOfLines?: number;
  allowFontScaling?: boolean;
};
const mounted = new Set<NodeProps>();
function useRecord(props: NodeProps) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
}
function mockLeaf(props: NodeProps) {
  useRecord(props);
  return null;
}
function mockContainer(props: NodeProps) {
  useRecord(props);
  return props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove() {} }) },
  View: mockContainer,
  Text: mockLeaf,
  TextInput: mockLeaf,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: mockLeaf,
  ErrorText: mockLeaf,
  Heading: mockLeaf,
  Pressable: mockContainer,
  Card: mockContainer,
}));
jest.mock('../src/FormScrollView', () => ({ FormScrollView: mockContainer }));
jest.mock('../src/screens/HistoryScreen', () => ({
  withNetworkTimeout: (request: Promise<unknown>) => request,
}));

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const t = DICTIONARIES.en;
const w = t.settings.languages;
const codes = SPOKEN.map(({ code }) => code);
const render = (node: ReactNode) => act(async () => root.render(node));
const labels = (role: string) =>
  [...mounted].filter((p) => p.accessibilityRole === role).map((p) => p.accessibilityLabel);
const find = (label: string) =>
  [...mounted].find((p) => (p.accessibilityLabel ?? p.label) === label);
const press = (label: string) =>
  act(async () => {
    find(label)!.onPress!();
  });
const search = (text: string) =>
  act(async () => {
    find(w.search)!.onChangeText!(text);
  });
const status = () => [...mounted].find((p) => p.role === 'status')?.children;
const person = (displayName: string, languages?: string[]) => ({
  id: displayName,
  displayName,
  languages,
  active: true,
});
function screen(
  staff: () => Promise<unknown>,
  setStaffLanguages: (
    ...args: Parameters<BusinessApi['setStaffLanguages']>
  ) => Promise<unknown> = jest.fn<BusinessApi['setStaffLanguages']>(),
) {
  return createElement(SalonLanguagesScreen, {
    api: { staff, setStaffLanguages } as unknown as BusinessApi,
    t,
    locale: 'en',
    title: 'Salon languages',
    salon: {
      orgId: 'org',
      locationId: 'loc',
      orgName: 'Salon',
      locationName: 'Central',
      city: 'Warsaw',
      currency: 'PLN',
      role: 'owner',
    },
    onBack: jest.fn(),
  });
}

it('retries incomplete staff data and offers no languages without active specialists', async () => {
  const staff = jest
    .fn<() => Promise<unknown>>()
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce([null, { ...person('Inactive', ['fr']), active: false }]);
  await render(screen(staff));
  await press(t.retry);
  expect([...mounted].some((p) => p.children === w.nobody)).toBe(true);
  expect(labels('button')).toEqual([]);
});

it('offers every language for missing or unknown codes and none when all are spoken', async () => {
  await render(screen(async () => [person('Jo'), person('Ana', ['xx'])]));
  expect(labels('button')).toEqual([w.add]);
  await press(w.add);
  expect(labels('button')).toHaveLength(codes.length);
  await search(' ukrainian ');
  expect(labels('button')).toEqual(['Українська: Ukrainian']);
  await render(null);
  await render(screen(async () => [person('Jo', [...codes, 'xx', 'pl']), person('Ana', ['pl'])]));
  expect(labels('button')).toHaveLength(codes.length + 1);
  expect(labels('button')).toContain('Polski: Jo, Ana');
  await press(w.add);
  expect(status()).toBe(w.none);
  expect(labels('button')).toEqual([]);
});

it('locks pending edits and retries only the failed specialist using their latest languages', async () => {
  const jo = person('Jo', []);
  const ana = person('Ana', []);
  let reject!: (error: Error) => void;
  const pending = new Promise<never>((_, fail) => {
    reject = fail;
  });
  const save = jest
    .fn<(...args: Parameters<BusinessApi['setStaffLanguages']>) => Promise<unknown>>()
    .mockResolvedValueOnce({ ...jo, languages: ['de'] })
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce({ ...ana, languages: ['pl', 'de'] });
  await render(screen(async () => [jo, ana], save));
  await press(w.add);
  await press('Deutsch: German');
  await press('Jo');
  await press('Ana');
  await press(t.settings.save);
  expect(find('Ana')).toMatchObject({ accessibilityState: { checked: true, disabled: true } });
  expect(find(t.settings.save)?.busy).toBe(true);
  await press(t.settings.save);
  expect(save).toHaveBeenCalledTimes(2);
  jo.languages = ['de'];
  await act(async () => reject(new Error('offline')));
  expect([...mounted].some((p) => p.children === t.error.network)).toBe(true);
  expect(find('Ana')).toMatchObject({ accessibilityState: { checked: true, disabled: false } });
  ana.languages = ['pl'];
  await press(t.settings.save);
  expect(save.mock.calls).toEqual([
    ['org', 'loc', 'Jo', ['de']],
    ['org', 'loc', 'Ana', ['de']],
    ['org', 'loc', 'Ana', ['pl', 'de']],
  ]);
  expect(status()).toBe(t.salon.saved);
  expect(labels('button')).toContain('Deutsch: Jo, Ana');
  expect(find(t.settings.save)).toBeUndefined();
});

it('keeps a late staff response out of a newly opened salon', async () => {
  let finish!: (value: unknown) => void;
  await render(
    screen(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    ),
  );
  expect(status()).toBe(t.loading);
  await render(null);
  await render(screen(async () => [person('Ana', ['en'])]));
  await act(async () => finish([person('Jo', ['pl'])]));
  expect(labels('button')).toEqual(['English: Ana', w.add]);
});

it.each(['pl', 'uk', 'ru', 'en'] as const)(
  'has a nonblank %s name for every spoken language',
  (locale) => {
    const names = languageNames[locale];
    expect(Object.keys(names).sort()).toEqual([...codes].sort());
    for (const name of Object.values(names)) expect(name.trim()).not.toBe('');
  },
);

it('expands an empty checklist, searches localized names and announces errors for all selections', async () => {
  const onToggle = jest.fn();
  const checklist = (chosen: SpokenLanguage[], disabled = false) =>
    createElement(LanguageChecklist, {
      t,
      locale: 'en',
      saved: ['de'],
      chosen,
      disabled,
      onToggle,
      error: disabled ? t.error.network : undefined,
      describedBy: disabled ? 'save-error' : undefined,
    });
  await render(checklist([]));
  expect(labels('checkbox')).toHaveLength(6);
  expect(find('Deutsch')).toMatchObject({ 'aria-checked': false });
  await press(w.all);
  expect(labels('checkbox')).toHaveLength(codes.length);
  await search('zzz');
  expect(status()).toBe(w.none);
  await search('GERMAN');
  expect(labels('checkbox')).toEqual(['Deutsch']);
  await press('Deutsch');
  expect(onToggle).toHaveBeenCalledWith('de');
  await search('');
  await render(checklist(codes, true));
  for (const { name } of SPOKEN)
    expect(find(name)).toMatchObject({
      accessibilityState: { checked: true, disabled: true },
      accessibilityHint: t.error.network,
      'aria-checked': true,
      'aria-invalid': true,
      'aria-describedby': 'save-error',
    });
});

it('allows long names and translations to wrap at 320 px with double text size', async () => {
  const name = 'Aleksandra Nowak-Kowalska';
  await render(screen(async () => [person(name, ['az'])]));
  function expectWrapping(label: string, text: string) {
    const row = find(label)!;
    expect(StyleSheet.flatten(row.style)).not.toHaveProperty('height');
    const caption = [...mounted].find((p) => p.children === text)!;
    expect(caption.numberOfLines).toBeUndefined();
    expect(caption.allowFontScaling).not.toBe(false);
    expect(StyleSheet.flatten(caption.style)).not.toHaveProperty('height');
  }
  function expectFlexibleColumn() {
    expect(
      [...mounted].some((p) => {
        const style = StyleSheet.flatten(p.style);
        return style?.flex === 1 && style.minWidth === 0;
      }),
    ).toBe(true);
  }
  expectFlexibleColumn();
  const label = 'Azərbaycanca: ' + name;
  expectWrapping(label, name);
  await press(label);
  expectWrapping(name, name);
  expect(StyleSheet.flatten([...mounted].find((p) => p.children === name)!.style)).toMatchObject({
    flex: 1,
  });
  await render(
    createElement(LanguageChecklist, {
      t,
      locale: 'en',
      saved: [],
      chosen: ['az'],
      disabled: false,
      onToggle: jest.fn(),
    }),
  );
  expectFlexibleColumn();
  expectWrapping('Azərbaycanca', 'Azerbaijani');
  expectWrapping('Azərbaycanca', 'Azərbaycanca');
});
