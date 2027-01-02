import { act, Children, createElement, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi } from '../src/api';
import { showFor } from '../src/american';
import { DICTIONARIES } from '../src/i18n';
import type { MyRights } from '../src/newVisit';
import { NewVisitScreen } from '../src/screens/NewVisitScreen';

type Control = {
  children?: ReactNode;
  action?: ReactNode;
  label?: string;
  disabled?: boolean;
  accessibilityLabel?: string;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  lines?: [string, string][];
  error?: string;
  onRetry?: () => void;
};
let page: Control;
vi.mock('../src/screens/VisitActionLayout', () => ({
  VisitActionLayout: (props: Control) => {
    page = props;
    return null;
  },
}));
vi.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => true }));
vi.mock('../src/settleHold', () => ({ useSettleHold: () => {} }));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  FlatList: () => null,
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 1, scale: 1 }),
}));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  root = createRoot({
    nodeType: 1,
    tagName: 'DIV',
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  showFor('Europe/Warsaw', 'pl');
  vi.unstubAllGlobals();
});

function controls(node: ReactNode = page.children): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child)
      ? [child.props, ...(child.props.children ? controls(child.props.children) : [])]
      : [],
  );
}
const words = () => DICTIONARIES.en.newVisit;
const press = (label: string) =>
  act(async () => controls().find((c) => c.label === label)!.onPress!());
const save = () => controls(page.action)[0]!;
const tax = () => controls().find((c) => c.onRetry);

const quote = {
  priceGrosze: 5000,
  dueGrosze: 5500,
  salesTax: { servicePercent: 10, productPercent: 0, serviceTaxGrosze: 500, productTaxGrosze: 0 },
};
async function open(timeZone: string, visitPrice: BusinessApi['visitPrice']) {
  const createAppointment = vi.fn().mockResolvedValue({ id: 'saved', date: '2027-01-15' });
  const service = { id: 'cut', active: true, name: 'Cut', staffIds: ['ann'], durationMinutes: 30 };
  const api = {
    services: async () => [{ ...service, priceGrosze: 5000 }],
    staff: async () => [{ id: 'ann', active: true, displayName: 'Ann', serviceIds: ['cut'] }],
    availability: async () => ({ durationMinutes: 30, slots: [] }),
    calendar: async () => ({ appointments: [] }),
    createAppointment,
    visitPrice,
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(NewVisitScreen, {
        api,
        locale: 'en',
        t: DICTIONARIES.en,
        today: '2027-01-15',
        date: '2027-01-15',
        timeZone,
        salon: {
          orgId: 'o',
          orgName: 'O',
          locationId: 'l',
          locationName: 'L',
          role: 'owner',
          city: 'NYC',
          currency: 'USD',
        },
        me: { role: 'owner', permissions: { changeOwnAppointments: true } } as MyRights,
        mineId: null,
        preset: {
          serviceId: 'cut',
          staffId: 'ann',
          date: '2027-01-15',
          client: { name: 'Eve', phone: '+12125550123', email: '' },
        },
        onBack: vi.fn(),
        onCreated: vi.fn(),
      }),
    ),
  );
  if (!controls().some((c) => c.label === words().walkIn)) await press(words().otherTime);
  await press(words().walkIn);
  await act(async () => {
    controls().find((c) => c.accessibilityLabel?.startsWith(words().startTime.slice(0, 5)))!
      .onChangeText!(timeZone === 'America/New_York' ? '10:05 AM' : '10:05');
  });
  await press(words().paid);
  return createAppointment;
}

it('shows the tax and the sum of a paid visit in the USA, and sends the sum', async () => {
  const visitPrice = vi.fn().mockRejectedValueOnce(new ApiError(500, 'x')).mockResolvedValue(quote);
  showFor('America/New_York', 'en');
  const create = await open('America/New_York', visitPrice);
  // Without the sum nothing can be taken.
  expect(tax()!.error).toBe(DICTIONARIES.en.error.generic);
  expect(save().disabled).toBe(true);
  await act(async () => tax()!.onRetry!());
  expect(visitPrice).toHaveBeenLastCalledWith('o', 'l', {
    serviceId: 'cut',
    staffId: 'ann',
    start: '2027-01-15T15:05:00.000Z',
  });
  expect(tax()!.lines).toEqual([
    ['Sales tax on services 10%', '$5.00'],
    [DICTIONARIES.en.accounting.total, '$55.00'],
  ]);
  expect(save().label).toContain('55');
  await act(async () => save().onPress!());
  expect(create.mock.calls[0]![2]).toMatchObject({ paid: true, dueGrosze: 5500 });
});

it('leaves a salon outside the USA as it was', async () => {
  const visitPrice = vi.fn();
  const create = await open('Europe/Warsaw', visitPrice);
  expect(tax()).toBeUndefined();
  await act(async () => save().onPress!());
  expect(create).toHaveBeenCalledOnce();
  expect(create.mock.calls[0]![2]).not.toHaveProperty('dueGrosze');
  expect(visitPrice).not.toHaveBeenCalled();
});
