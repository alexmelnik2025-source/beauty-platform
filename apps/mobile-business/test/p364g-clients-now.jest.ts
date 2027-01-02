import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import { BusinessApi, type Location } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import type { PublicHours } from '../src/openNow';
import { ClientsNowCard } from '../src/screens/ClientsNowCard';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type ElementProps = {
  children?: ReactNode;
  style?: ViewStyle;
  accessibilityLabel?: string;
  a11yLabel?: string;
  onPress?: () => void;
  maxFontSizeMultiplier?: number;
  numberOfLines?: number;
  allowFontScaling?: boolean;
};

const mockMounted = new Set<ElementProps>();
function mockElement(props: ElementProps) {
  const React = jest.requireActual<typeof import('react')>('react');
  React.useEffect(() => {
    mockMounted.add(props);
    return () => {
      mockMounted.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
  View: mockElement,
  Text: mockElement,
}));
jest.mock('../src/ui', () => ({
  ...jest.requireActual<object>('../src/ui'),
  Button: mockElement,
  ErrorText: mockElement,
}));

const t = DICTIONARIES.pl;
const date = '2026-12-23';
let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
  jest.useFakeTimers({ now: Date.parse(date + 'T10:03:00Z') });
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const texts = () =>
  [...mockMounted]
    .flatMap((p) => (Array.isArray(p.children) ? p.children : [p.children]))
    .filter((v) => typeof v === 'string');
const button = (label: string) =>
  [...mockMounted].find((p) => (p.a11yLabel ?? p.accessibilityLabel) === label && p.onPress);
function expectScalable(text: string) {
  const node = [...mockMounted].find((p) => p.children === text);
  expect(node).toBeDefined();
  expect(node?.numberOfLines).toBeUndefined();
  expect(node?.allowFontScaling).not.toBe(false);
  expect(node?.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
  const style = StyleSheet.flatten(node?.style);
  expect(style?.height).toBeUndefined();
  expect(style?.maxHeight).toBeUndefined();
}

const more = t.navigation.more + ': ' + t.clientsNow.label;
const retry = t.day.refresh + ': ' + t.clientsNow.label;
const loading = t.clientsNow.label + ': ' + t.loading;
const open: PublicHours = {
  timezone: 'UTC',
  openingHours: [],
  todayHours: { date, intervals: [{ start: '09:00', end: '17:00' }] },
};
const closed = { ...open, todayHours: { date, intervals: [] } };
const summary = fill(t.clientsNow.openUntil, { time: '17:00' });

function card(locationName = 'Salon') {
  const salon: SalonChoice = {
    orgId: 'org',
    orgName: 'Studio',
    locationId: 'loc',
    locationName,
    city: '',
    role: 'owner',
    currency: 'PLN',
  };
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const location = jest
    .spyOn(api, 'location')
    .mockResolvedValue({ onlineBookingEnabled: true, slug: 'studio' } as Location);
  const hours = jest.spyOn(api, 'publicHours').mockResolvedValue(open);
  const render = (reloads = 1) =>
    act(async () => root.render(h(ClientsNowCard, { api, t, salon, locale: 'pl', reloads })));
  return { api, location, hours, render };
}

it('shows public availability without reading any visits, even on a day without clients', async () => {
  const { api, render } = card();
  const visits = jest.spyOn(api, 'counterClients').mockResolvedValue([]);
  await render();
  expect(texts()).toContain(summary);
  await act(async () => button(more)!.onPress!());
  expect(texts()).toContain(fill(t.clientsNow.today, { hours: '09:00–17:00' }));
  expect(visits).not.toHaveBeenCalled();
});

it('keeps a long schedule scalable at 320 px and 200% without exposing client names', async () => {
  const locationName = 'Studio '.repeat(400);
  const { api, hours, render } = card(locationName);
  const name = 'Aleksandra-Kowalska'.repeat(100);
  const visits = jest.spyOn(api, 'counterClients').mockResolvedValue(
    Array.from({ length: 1000 }, (_, i) => ({
      appointmentId: String(i),
      customerId: String(i),
      name: name + i,
      start: date + 'T10:00:00Z',
      serviceName: 'Cut',
      staffName: 'Alex',
      onBill: false,
    })),
  );
  const intervals = Array.from({ length: 24 }, (_, i) => {
    const hour = String(i).padStart(2, '0');
    return { start: hour + ':00', end: hour + ':30' };
  });
  hours.mockResolvedValue({ ...open, todayHours: { date, intervals } });
  await render();
  await act(async () => button(more)!.onPress!());
  expectScalable(t.clientsNow.label);
  expectScalable(fill(t.clientsNow.openUntil, { time: '10:30' }));
  expectScalable(
    fill(t.clientsNow.today, {
      hours: intervals.map(({ start, end }) => start + '–' + end).join(', '),
    }),
  );
  expectScalable(t.clientsNow.hint);
  expect(visits).not.toHaveBeenCalled();
  expect(texts().join(' ')).not.toContain(name);
  expect(texts().join(' ')).not.toContain(locationName);
});

it.each(['success', 'failure'])(
  'ignores a late %s from an older revision of the same salon, including on remount',
  async (result) => {
    const { hours, render } = card();
    let finish!: () => void;
    hours.mockReturnValueOnce(
      new Promise((resolve, reject) => {
        finish = () => (result === 'success' ? resolve(closed) : reject(new Error()));
      }),
    );
    await render();
    expect(hours).toHaveBeenCalledTimes(1);
    await render(2);
    expect(texts()).toContain(summary);
    await act(async () => finish());
    expect(texts()).toContain(summary);
    expect(button(retry)).toBeUndefined();
    await act(async () => root.render(null));
    await render(2);
    expect(texts()).toContain(summary);
    expect(hours).toHaveBeenCalledTimes(2);
  },
);

it('retries failed settings with a loading state and uses the new slug only after recovery', async () => {
  const { location, hours, render } = card();
  let finish!: () => void;
  location.mockRejectedValueOnce(new Error()).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve({ onlineBookingEnabled: true, slug: 'recovered' } as Location);
    }),
  );
  await render();
  expect(texts()).toContain(t.error.network);
  await act(async () => button(retry)!.onPress!());
  expect(texts()).not.toContain(t.error.network);
  expect(button(retry)).toBeUndefined();
  expect([...mockMounted].some((p) => p.accessibilityLabel === loading)).toBe(true);
  expect(hours).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(location).toHaveBeenCalledTimes(2);
  expect(hours).toHaveBeenCalledTimes(1);
  expect(hours).toHaveBeenCalledWith('recovered');
  expect(texts()).toContain(summary);
  expect([...mockMounted].some((p) => p.accessibilityLabel === loading)).toBe(false);
});
