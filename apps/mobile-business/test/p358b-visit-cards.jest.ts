import { afterEach, expect, it, jest } from '@jest/globals';
import {
  act,
  createContext,
  createElement,
  useContext,
  type ReactNode,
  useLayoutEffect,
} from 'react';
import { StyleSheet, type ViewProps, type ViewStyle } from 'react-native';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { VisitScreen } from '../src/screens/VisitScreen';

// Keep the real cards, buttons and action layout. Record the enclosing views for each native control.
const Parents = createContext<ViewStyle[]>([]);
function MockView({ style, children }: ViewProps) {
  const parents = useContext(Parents);
  return createElement(
    Parents.Provider,
    { value: [StyleSheet.flatten(style) ?? {}, ...parents] },
    children,
  );
}
type Control = {
  accessibilityLabel?: string;
  disabled?: boolean;
  onPress?: () => void;
  children?: ReactNode;
  numberOfLines?: number;
};
const controls = new Map<Control, ViewStyle[]>();
function MockControl(props: Control) {
  const parents = useContext(Parents);
  useLayoutEffect(() => {
    controls.set(props, parents);
    return () => {
      controls.delete(props);
    };
  }, [props, parents]);
  return null;
}
function MockGroup({ children }: Control) {
  return children;
}
let mockFontScale = 2;
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: MockView,
  Text: MockControl,
  Pressable: MockControl,
  ActivityIndicator: () => null,
  useWindowDimensions: () => ({ width: 320, fontScale: mockFontScale }),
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
  mockFontScale = 2;
});

const service = 'Strzyżenie i modelowanie '.repeat(16).trim();
const staff = { id: 'a', displayName: 'Aleksandra Kowalska '.repeat(15).trim() };
const visit = {
  id: 'v',
  version: 3,
  date: '2026-01-02',
  time: '10:00',
  start: '2026-01-02T09:00Z',
  end: '2026-01-02T09:45Z',
  service: { id: 's', name: service },
  customer: null,
  staff: null,
  status: 'confirmed',
  awaitingApproval: false,
  priceGrosze: null,
  paidAt: null,
  tipGrosze: 0,
  durationMinutes: 45,
};
async function openVisit(
  overrides: {
    staff?: typeof staff;
    status?: 'cancelled';
    cancelReason?: string;
    awaitingApproval?: boolean;
  } = {},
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
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-01-01T08:00Z'));
  const detail = { ...visit, ...overrides };
  const approve = jest.fn(async () => ({ ...detail, version: 4, awaitingApproval: false }));
  const api = {
    appointment: async () => detail,
    visitPhotos: async () => ({ items: [] }),
    approve,
  } as unknown as BusinessApi;
  const onChanged = jest.fn();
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
        onChanged,
      }),
    ),
  );
  return { approve, onChanged };
}

const find = (label: string) => [...controls.keys()].find((c) => c.accessibilityLabel === label);
function button(label: string) {
  const control = find(label);
  if (!control?.onPress || control.disabled) throw new Error('Unavailable action: ' + label);
  return { press: control.onPress, parents: controls.get(control)! };
}
function expectFullText(value: string) {
  const text = [...controls.keys()].find(
    (c) => c.children === value || (Array.isArray(c.children) && c.children.includes(value)),
  );
  expect(text).toBeDefined();
  expect(text?.numberOfLines).toBeUndefined();
}

it('keeps cancellation available without a customer or a specialist', async () => {
  await openVisit();
  expectFullText(t.day.walkIn);
  expectFullText(t.day.unassigned);
  expect([...controls.keys()].some((c) => c.accessibilityLabel?.startsWith(t.clients.card))).toBe(
    false,
  );
  expect(find(t.visit.sms)).toBeUndefined();
  expect(find(t.visit.move)).toBeUndefined();
  button(t.visit.cancel);
});

it('keeps the cancellation reason and walk-in details without active visit actions', async () => {
  const cancelReason = 'Zmiana terminu';
  await openVisit({ status: 'cancelled', cancelReason });
  for (const text of [
    t.visit.status.cancelled,
    cancelReason,
    t.day.walkIn,
    t.day.unassigned,
    service,
  ])
    expectFullText(text);
  for (const label of [
    t.visit.cancel,
    t.visit.move,
    t.visit.approve,
    t.visit.markCame,
    t.checkout.settle,
  ])
    expect(find(label)).toBeUndefined();
});

it.each<[number, string]>([
  [1, 'row'],
  [2, 'column'],
])('lays out both actions at 320px and font scale %s', async (scale, direction) => {
  mockFontScale = scale;
  await openVisit({ staff });
  expectFullText(service);
  expectFullText(staff.displayName);
  const move = button(t.visit.move).parents;
  const cancel = button(t.visit.cancel).parents;
  expect(move[1]).toBe(cancel[1]);
  expect(move[1]?.flexDirection).toBe(direction);
  if (scale === 2) {
    for (const [wrapper] of [move, cancel])
      expect(wrapper).toMatchObject({ flexGrow: 0, flexBasis: 'auto' });
  }
});

it('approves once on two immediate taps and replaces approval with the stacked actions', async () => {
  const { approve, onChanged } = await openVisit({ staff, awaitingApproval: true });
  const { press } = button(t.visit.approve);
  await act(async () => {
    press();
    press();
  });
  expect(approve).toHaveBeenCalledTimes(1);
  expect(approve).toHaveBeenCalledWith('org', 'loc', visit.id, visit.version);
  expect(onChanged).toHaveBeenCalledTimes(1);
  expect(find(t.visit.approve)).toBeUndefined();
  for (const label of [t.visit.move, t.visit.cancel])
    expect(button(label).parents[1]?.flexDirection).toBe('column');
});
