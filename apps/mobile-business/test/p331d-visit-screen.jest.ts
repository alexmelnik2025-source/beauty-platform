import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode, useLayoutEffect } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import { BusinessApi, type AppointmentDetail, type VisitPhotoList } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { VisitScreen } from '../src/screens/VisitScreen';

type Control = {
  label?: string;
  busy?: boolean;
  onPress?: () => void;
  children?: ReactNode;
  style?: ViewStyle;
};
const mounted = new Set<Control>();
function useMounted(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return null;
}
function MockControl(props: Control) {
  return useMounted(props);
}
function MockGroup(props: Control) {
  useMounted(props);
  return props.children;
}
let mockScale = 1;
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, fontScale: mockScale }),
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  View: MockGroup,
  Text: MockControl,
  Image: MockControl,
}));
jest.mock('../src/FormScrollView', () => ({ FormScrollView: MockGroup }));
jest.mock('../src/screens/InvibWork', () => ({ VisitInvib: () => null }));
jest.mock('../src/screens/FinishVisit', () => ({ FinishVisit: () => null }));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: MockControl,
  Pressable: MockControl,
  ErrorText: MockControl,
  Heading: MockControl,
  Card: MockGroup,
}));
jest.mock('../src/screens/VisitCards', () => ({
  VisitClientCard: () => null,
  CardLine: MockGroup,
  VisitCorrectionDialog: () => null,
}));
jest.mock('../src/screens/ProductSalesSection', () => ({ ProductSalesSection: () => null }));
jest.mock('../src/screens/VisitVoucherSection', () => ({ VisitVoucherSection: () => null }));
jest.mock('../src/screens/ToHandSection', () => ({ ToHandSection: () => null }));
jest.mock('../src/screens/CounterSaleScreen', () => ({}));
jest.mock('../src/screens/ClientScreen', () => ({}));
jest.mock('../src/screens/VisitCheckout', () => ({}));
const t = DICTIONARIES.pl;
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'staff',
  currency: 'PLN',
} as const;
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
const common = { api, salon, t, locale: 'pl', timeZone: 'Europe/Warsaw' } as const;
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
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});
const detail = {
  id: 'visit',
  locationId: salon.locationId,
  version: 1,
  status: 'confirmed',
  source: 'manual',
  date: '2099-01-02',
  time: '10:00',
  start: '2099-01-02T09:00:00Z',
  end: '2099-01-02T10:00:00Z',
  staff: { id: 's', displayName: 'Anna' },
  service: { id: 'svc', name: 'Cut' },
  customer: null,
  priceGrosze: null,
  tipGrosze: 0,
  durationMinutes: 60,
  paidAt: null,
} as AppointmentDetail;
const render = () =>
  act(async () =>
    root.render(
      createElement(VisitScreen, {
        ...common,
        id: detail.id,
        canChange: true,
        onBack: jest.fn(),
        onChanged: jest.fn(),
      }),
    ),
  );
const texts = () => [...mounted].map((c) => c.children);
const refresh = () => [...mounted].find((c) => c.label === t.day.refresh);
beforeEach(() => {
  mockScale = 1;
  jest.spyOn(api, 'appointment').mockResolvedValue(detail);
  jest.spyOn(api, 'visitPhotos').mockResolvedValue({ items: [], deleteAfter: null });
});
it.each([
  null,
  {},
  { ...detail, service: null },
  { ...detail, end: 'bad' },
  { ...detail, id: 'other' },
  { ...detail, locationId: 'other' },
  { ...detail, priceGrosze: undefined },
])('allows retry after incomplete detail %#', async (response) => {
  jest.mocked(api.appointment).mockResolvedValueOnce(response as AppointmentDetail);
  await render();
  expect(texts()).toContain(t.error.generic);
  const retry = refresh()!;
  await act(async () => {
    retry.onPress!();
    retry.onPress!();
  });
  expect(api.appointment).toHaveBeenCalledTimes(2);
  expect(texts()).toContain('Cut');
  expect(refresh()).toBeUndefined();
});
it('retries once after a network failure and clears the error', async () => {
  jest.mocked(api.appointment).mockRejectedValueOnce(new Error('offline'));
  await render();
  expect(texts()).toContain(t.error.network);
  const retry = refresh()!;
  await act(async () => {
    retry.onPress!();
    retry.onPress!();
  });
  expect(api.appointment).toHaveBeenCalledTimes(2);
  expect(texts()).not.toContain(t.error.network);
  expect(texts()).toContain('Cut');
});
it.each([{}, null, { items: [null] }, { items: [{ id: 'p' }] }])(
  'retries broken photos independently of the visit %#',
  async (response) => {
    jest.mocked(api.visitPhotos).mockResolvedValueOnce(response as VisitPhotoList);
    await render();
    expect(texts()).toContain('Cut');
    expect(texts()).toContain(t.error.generic);
    await act(async () => {
      refresh()!.onPress!();
    });
    expect(api.visitPhotos).toHaveBeenCalledTimes(2);
    expect(api.appointment).toHaveBeenCalledTimes(1);
    expect(refresh()).toBeUndefined();
  },
);
it.each([
  [1, 'row'],
  [2, 'column'],
] as [number, string][])(
  'lays out both actions at 320px and scale %s',
  async (scale, direction) => {
    mockScale = scale;
    await render();
    const labels = [...mounted].map((c) => c.label);
    expect(labels).toEqual(expect.arrayContaining([t.visit.move, t.visit.cancel]));
    const styles = [...mounted].map((c) => StyleSheet.flatten(c.style));
    expect(styles.find((s) => s?.alignContent === 'stretch')?.flexDirection).toBe(direction);
  },
);
