import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode, useLayoutEffect } from 'react';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { VisitScreen } from '../src/screens/VisitScreen';

type NativeProps = {
  accessibilityLabel?: string;
  accessibilityRole?: string;
  disabled?: boolean;
  onPress?: () => void;
  children?: ReactNode;
};
const controls = new Set<NativeProps>();
function MockControl(props: NativeProps) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function MockGroup({ children }: NativeProps) {
  return children;
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: MockGroup,
  Text: MockControl,
  Pressable: MockControl,
  ActivityIndicator: () => null,
  useWindowDimensions: () => ({ width: 375, fontScale: 1 }),
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
}));
jest.mock('../src/screens/InvibWork', () => ({ VisitInvib: () => null }));
jest.mock('../src/screens/FinishVisit', () => ({ FinishVisit: () => null }));
jest.mock('../src/FormScrollView', () => ({ FormScrollView: MockGroup }));
jest.mock('../src/screens/ProductSalesSection', () => ({ ProductSalesSection: () => null }));
jest.mock('../src/screens/ToHandSection', () => ({ ToHandSection: () => null }));
jest.mock('../src/screens/RebookOfferSection', () => ({ RebookOfferSection: () => null }));
jest.mock('../src/screens/ClientScreen', () => ({}));
jest.mock('../src/screens/CounterSaleScreen', () => ({}));

const t = DICTIONARIES.ru;
let root: { render(node: ReactNode): void; unmount(): void };
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});

async function openVisit(
  status: 'confirmed' | 'completed' | 'no_show',
  priceGrosze: number | null,
  upcoming = false,
) {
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
  jest
    .spyOn(Date, 'now')
    .mockReturnValue(Date.parse(upcoming ? '2026-01-02T08:00Z' : '2026-01-02T11:00Z'));
  const visit = {
    id: 'v',
    version: 1,
    date: '2026-01-02',
    time: '10:00',
    start: '2026-01-02T09:00Z',
    end: '2026-01-02T09:45Z',
    service: { id: 's', name: 'Strzyżenie' },
    customer: { id: 'c', name: 'Jan Kowalski' },
    staff: { id: 'a', displayName: 'Anna' },
    status,
    priceGrosze,
    paidAt: null,
    tipGrosze: 0,
    durationMinutes: 45,
  };
  const api = {
    appointment: async () => visit,
    visitPhotos: async () => ({ items: [] }),
    lastVisit: async () => ({ lastVisit: null }),
    customer: async () => ({ products: [] }),
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(VisitScreen, {
        api,
        id: visit.id,
        t,
        locale: 'ru',
        timeZone: 'Europe/Warsaw',
        canChange: true,
        salon: {
          orgId: 'org',
          orgName: 'Salon',
          locationId: 'loc',
          locationName: 'Salon',
          city: '',
          role: 'staff',
          currency: 'PLN',
        },
        onBack: jest.fn(),
        onChanged: jest.fn(),
      }),
    ),
  );
}

function expectButton(label: string) {
  const matches = [...controls].filter((control) => control.accessibilityLabel === label);
  expect(matches).toHaveLength(1);
  expect(matches[0]).toMatchObject({ accessibilityRole: 'button', onPress: expect.any(Function) });
  expect(matches[0]?.disabled).not.toBe(true);
}

it.each([
  { status: 'confirmed', price: null, upcoming: true, action: t.visit.move },
  { status: 'confirmed', price: null, upcoming: false, action: t.visit.markCame },
  { status: 'completed', price: 10000, upcoming: false, action: t.checkout.settle },
] as const)(
  'exposes an enabled "$action" button and visit details',
  async ({ status, price, upcoming, action }) => {
    await openVisit(status, price, upcoming);
    expectButton(action);
    expectButton(t.clients.card + ': Jan Kowalski');
    const text = [...controls].map((control) => control.children);
    expect(text).toContain(t.visit.status[status]);
    expect(text).toContain('Strzyżenie');
    expect(text).toContainEqual(['10:00', '–', '10:45']);
    for (const other of [t.visit.move, t.visit.markCame, t.checkout.settle]) {
      if (other !== action)
        expect([...controls].some((c) => c.accessibilityLabel === other)).toBe(false);
    }
  },
);

it('shows the no-show status without offering payment or rescheduling', async () => {
  await openVisit('no_show', null);
  const mounted = [...controls];
  expect(mounted.map((control) => control.children)).toContain(t.visit.status.no_show);
  const labels = mounted.map((control) => control.accessibilityLabel);
  expect(labels).not.toContain(t.checkout.settle);
  expect(labels).not.toContain(t.visit.move);
});
