import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SPOKEN, nativeName } from '../src/profile';
import { SalonLanguagesScreen } from '../src/screens/SalonLanguagesScreen';

type NodeProps = {
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  busy?: boolean;
  onPress?: () => void;
  accessibilityState?: { checked: boolean; disabled: boolean };
  maxFontSizeMultiplier?: number;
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
const find = (label: string) =>
  [...mounted].find((p) => (p.accessibilityLabel ?? p.label) === label);
const press = (label: string) =>
  act(async () => {
    const control = find(label);
    if (!control?.onPress) throw new Error(`Missing control: ${label}`);
    control.onPress();
  });
const buttons = () =>
  [...mounted].filter((p) => p.accessibilityRole === 'button').map((p) => p.accessibilityLabel);
const hasText = (text: string) => [...mounted].some((p) => p.children === text);
const person = (id: string, displayName: string, languages: string[]) => ({
  id,
  displayName,
  languages,
  active: true,
});

async function openSalon(...team: ReturnType<typeof person>[]) {
  const staff = jest.fn(async () => team);
  const setStaffLanguages = jest.fn(
    async (_org: string, _location: string, id: string, languages: string[]) => {
      const member = team.find((p) => p.id === id);
      if (!member) throw new Error('Unexpected specialist');
      const saved = { ...member, languages };
      team[team.indexOf(member)] = saved;
      return saved;
    },
  );
  await act(async () =>
    root.render(
      createElement(SalonLanguagesScreen, {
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
      }),
    ),
  );
  return { staff, setStaffLanguages };
}

it('adds the first language and returns it to the picker after removing the last speaker', async () => {
  const { setStaffLanguages } = await openSalon(person('a', 'Ada', []), person('b', 'Ben', []));
  expect(buttons()).toEqual([w.add]);
  await press(w.add);
  await press('Polski: Polish');
  expect(find('Ada')?.accessibilityState?.checked).toBe(false);
  await press('Ada');
  await press(t.settings.save);
  expect(buttons()).toEqual(['Polski: Ada', w.add]);
  await press('Polski: Ada');
  await press('Ada');
  await press('Ada');
  expect(find(t.settings.save)).toBeUndefined();
  await press('Ada');
  await press(t.settings.save);
  expect(setStaffLanguages.mock.calls).toEqual([
    ['org', 'loc', 'a', ['pl']],
    ['org', 'loc', 'a', []],
  ]);
  expect(buttons()).toEqual([w.add]);
  expect(hasText(w.nobody)).toBe(false);
  await press(w.add);
  expect(buttons()).toContain('Polski: Polish');
  expect(buttons()).toHaveLength(codes.length);
});

it('offers only the removed language after editing a salon with every language split across staff', async () => {
  const rest = codes.filter((code) => code !== 'pl');
  const { setStaffLanguages } = await openSalon(
    person('a', 'Ada', ['pl']),
    person('b', 'Ben', rest),
  );
  expect(buttons()).toEqual([
    ...SPOKEN.map(({ code, name }) => `${nativeName(name)}: ${code === 'pl' ? 'Ada' : 'Ben'}`),
    w.add,
  ]);
  await press('Polski: Ada');
  await press('Ada');
  await press(t.settings.save);
  expect(setStaffLanguages.mock.calls).toEqual([['org', 'loc', 'a', []]]);
  expect(buttons()).toHaveLength(rest.length + 1);
  await press(w.add);
  expect(buttons()).toEqual(['Polski: Polish']);
});

it('retains the unchecked last language on failure and preserves a concurrent addition on retry', async () => {
  const ada = person('a', 'Ada', ['pl']);
  const { setStaffLanguages, staff } = await openSalon(ada);
  setStaffLanguages.mockRejectedValueOnce(new Error('offline'));
  await press('Polski: Ada');
  await press('Ada');
  await press(t.settings.save);
  expect(hasText(t.error.network)).toBe(true);
  expect(hasText(t.salon.saved)).toBe(false);
  expect(find('Ada')?.accessibilityState).toEqual({ checked: false, disabled: false });
  expect(find(t.settings.save)?.busy).toBe(false);
  staff.mockResolvedValueOnce([{ ...ada, languages: ['pl', 'de'] }]);
  await press(t.settings.save);
  expect(setStaffLanguages.mock.calls).toEqual([
    ['org', 'loc', 'a', []],
    ['org', 'loc', 'a', ['de']],
  ]);
  expect(hasText(t.error.network)).toBe(false);
  expect(hasText(t.salon.saved)).toBe(true);
  expect(buttons()).toEqual(['Deutsch: Ada', w.add]);
  expect(find(t.settings.save)).toBeUndefined();
});

it('keeps the picker and multi-speaker captions expandable at 320 px and 200% font scale', async () => {
  const names = ['Aleksandra Nowak-Kowalska', 'Katarzyna Zielińska'];
  await openSalon(...names.map((name) => person(name, name, [])));
  function expectExpandable(label: string, caption: string) {
    const row = find(label)!;
    const text = [...mounted].find((p) => p.children === caption)!;
    for (const node of [row, text]) {
      const style = StyleSheet.flatten(node.style)!;
      expect(style.height).toBeUndefined();
      expect(style.maxHeight).toBeUndefined();
    }
    expect(text.numberOfLines).toBeUndefined();
    expect(text.allowFontScaling).not.toBe(false);
    expect(text.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
  }
  await press(w.add);
  const label = 'Azərbaycanca: Azerbaijani';
  expectExpandable(label, 'Azerbaijani');
  expectExpandable(label, 'Azərbaycanca');
  await press(label);
  for (const name of names) await press(name);
  await press(t.settings.save);
  const caption = names.join(', ');
  expectExpandable('Azərbaycanca: ' + caption, caption);
});
