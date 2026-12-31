import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import type { BusinessApi, LocationCountry } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { NewSalonScreen } from '../src/screens/NewSalonScreen';
import { newSalonLabels } from '../src/screens/newSalonLabels';
import { warsaw, prague } from './salonCountries';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityValue?: { text: string };
  disabled?: boolean;
  style?: (state: { pressed: boolean }) => StyleProp<ViewStyle>;
  onPress?: () => void;
};
const mounted = new Set<Control>();
function useControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
}
function MockText(props: Control) {
  useControl(props);
  return null;
}
function MockView(props: Control) {
  useControl(props);
  return props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  View: MockView,
  ScrollView: MockView,
  Pressable: MockView,
  Text: MockText,
  TextInput: MockText,
}));
const originalNames = Object.getOwnPropertyDescriptor(Intl, 'DisplayNames');
const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      innerWidth: 320,
      innerHeight: 640,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function control(label: string) {
  const matches = [...mounted].filter((p) => p.accessibilityLabel === label);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
afterEach(() => {
  if (originalNames) Object.defineProperty(Intl, 'DisplayNames', originalNames);
  else Reflect.deleteProperty(Intl, 'DisplayNames');
});

function open(
  locationCountries: BusinessApi['locationCountries'],
  locale: keyof typeof newSalonLabels = 'en',
) {
  return act(async () =>
    root.render(
      createElement(NewSalonScreen, {
        api: { locationCountries } as BusinessApi,
        locale,
        t: DICTIONARIES[locale],
        organization: { id: 'org', name: 'Studio' },
        onBack: jest.fn(),
        onCreated: jest.fn(),
        onOrganizationCreated: jest.fn(),
      }),
    ),
  );
}
const t = DICTIONARIES.en;
const locationLabel = t.salon.choiceChange + ': ' + t.salonCountry.location;

it.each([{ country: 'P' }, { currency: 'EU' }, { timezone: '' }, { postalCodePattern: '[' }])(
  'blocks partial markets (%p) and retries once on a double press',
  async (partial) => {
    const load = jest
      .fn<BusinessApi['locationCountries']>()
      .mockResolvedValueOnce([warsaw, { ...prague, ...partial }])
      .mockResolvedValueOnce([prague]);
    await open(load);
    expect(control(t.newSalon.create).disabled).toBe(true);
    expect(control(locationLabel).disabled).toBe(true);
    const retry = control(t.retry).onPress!;
    await act(async () => {
      retry();
      retry();
    });
    expect(load).toHaveBeenCalledTimes(2);
    expect(control(locationLabel).accessibilityValue?.text).toBe(prague.name);
    expect(control(t.newSalon.create).disabled).toBeFalsy();
  },
);

it('distinguishes an empty list from a failed refresh and ignores a late reply after leaving', async () => {
  let finish!: (rows: LocationCountry[]) => void;
  const load = jest
    .fn<BusinessApi['locationCountries']>()
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
  await open(load);
  expect(control(t.newSalon.create).disabled).toBe(true);
  await act(async () => control(t.day.refresh).onPress!());
  await act(async () => control(t.retry).onPress!());
  await act(async () => root.render(null));
  await open(async () => [warsaw]);
  await act(async () => finish([prague]));
  expect(control(locationLabel).accessibilityValue?.text).toBe(warsaw.name);
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'reads the supplied country name and stacks the zone at 320px and 200%% (%s)',
  async (locale) => {
    Object.defineProperty(Intl, 'DisplayNames', {
      configurable: true,
      value: class {
        of(code: string) {
          return code;
        }
      },
    });
    const market = {
      ...warsaw,
      country: 'XK',
      name: 'Kosovo',
      currency: 'EUR',
      timezone: 'Europe/Pristina',
    };
    await open(async () => [market], locale);
    const dict = DICTIONARIES[locale];
    const change = dict.salon.choiceChange + ': ';
    expect(control(change + dict.salonCountry.location).accessibilityValue?.text).toBe(market.name);
    const zone = control(change + dict.salonCountry.zone);
    expect(zone.accessibilityValue?.text).toBe(market.timezone);
    expect(StyleSheet.flatten(zone.style?.({ pressed: false }))?.flexDirection).toBe('column');
    expect([...mounted].some((p) => p.children === newSalonLabels[locale].zone)).toBe(true);
  },
);
