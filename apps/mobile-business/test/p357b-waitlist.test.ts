import { act, Children, createElement, isValidElement, useEffect, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi, type MyWaitlist, type SalonWaitlist } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { MyWaitlistScreen } from '../src/screens/MyWaitlistScreen';
import { WaitlistSection } from '../src/screens/WaitlistSection';
import { waitlistWords } from '../src/waitlistWords';

type Props = {
  children?: ReactNode;
  label?: string;
  disabled?: boolean;
  onPress?: () => void | Promise<void>;
};

// Track only mounted text and controls while React runs the real screen effects.
const mounted = new Set<Props>();
function Element(props: Props) {
  useEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return Children.toArray(props.children).filter(isValidElement);
}

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  ScrollView: Element,
  View: Element,
  Text: Element,
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: Element,
  Pressable: Element,
  Card: Element,
  Heading: Element,
  ErrorText: Element,
  LoadingCards: Element,
}));

const t = DICTIONARIES.pl;
const w = t.waitlist;
const date = '2027-01-01';
const entry = {
  id: 'request',
  date,
  name: 'Anna',
  serviceId: 'cut',
  serviceName: 'Cut',
  status: 'waiting' as const,
  createdAt: '2027-01-01T10:00:00Z',
  staffId: null,
  staffName: null,
  phone: null,
  email: 'anna@example.org',
  autoBook: false,
  windowFrom: null,
  windowTo: null,
  offerTime: null,
  offerExpiresAt: null,
  notifiedAt: null,
};
const list = { from: date, items: [entry] };
function setup(locationId: string) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const salon = {
    orgId: 'org',
    orgName: 'Org',
    locationId,
    locationName: 'Salon',
    role: 'owner' as const,
    city: 'Warsaw',
    currency: 'PLN',
  };
  return {
    api,
    salon,
    t,
    timeZone: 'Europe/Warsaw',
    date,
    today: date,
    reload: 0,
    standalone: true,
    onBook: vi.fn(),
  };
}

let root: { render(node: ReactNode): void; unmount(): void };
async function mount(node: ReactNode) {
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = await vi.importActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
  await act(async () => root.render(node));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const texts = () => [...mounted].map((p) => p.children);
const button = (label: string) => [...mounted].find((p) => p.label === label);
function press(label: string) {
  const control = button(label);
  expect(control?.onPress).toBeTypeOf('function');
  expect(control?.disabled).not.toBe(true);
  return control!.onPress!();
}

it('keeps an incomplete specialist list distinct from an empty list through a failed retry', async () => {
  const { api, salon, timeZone } = setup('staff');
  const read = vi
    .spyOn(api, 'myWaitlist')
    .mockResolvedValueOnce({} as MyWaitlist)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ items: [] });
  await mount(
    createElement(MyWaitlistScreen, {
      api,
      salon: { ...salon, role: 'staff' },
      t,
      timeZone,
      locale: 'pl',
      staffId: 'staff',
      canBook: true,
      onBooked: vi.fn(),
      onBack: vi.fn(),
    }),
  );
  expect(texts()).toContain(t.error.generic);
  expect(texts()).not.toContain(t.mySpace.nobodyWaits);
  await act(async () => press(t.retry));
  expect(texts()).toContain(t.error.network);
  expect(texts()).not.toContain(t.mySpace.nobodyWaits);
  await act(async () => press(t.retry));
  expect(read).toHaveBeenCalledTimes(3);
  expect(texts()).toContain(t.mySpace.nobodyWaits);
  expect(texts()).not.toContain(t.error.network);
  expect(button(t.retry)).toBeUndefined();
  expect(button(t.mySpace.pick)).toBeUndefined();
});

it('drops a request when its booking check returns after Warsaw midnight', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-01T22:59:59Z'));
  const props = setup('midnight');
  let finish!: (value: SalonWaitlist) => void;
  const pending = new Promise<SalonWaitlist>((resolve) => {
    finish = resolve;
  });
  const read = vi
    .spyOn(props.api, 'waitlist')
    .mockResolvedValueOnce(list)
    .mockReturnValueOnce(pending);
  await mount(createElement(WaitlistSection, props));
  expect(texts()).toContain(entry.name);
  await act(async () => {
    void press(w.book);
  });
  expect(read).toHaveBeenCalledTimes(2);
  vi.setSystemTime(new Date('2027-01-01T23:00:00Z'));
  await act(async () => finish(list));
  expect(props.onBook).not.toHaveBeenCalled();
  expect(texts()).toContain(t.clients.bonus.changed);
  expect(texts()).not.toContain(entry.name);
  expect(button(w.book)).toBeUndefined();
  expect(button(w.remove)).toBeUndefined();
});

it('retries a double-tapped removal and keeps a client who accepted the offer meanwhile', async () => {
  const props = setup('removal');
  vi.spyOn(props.api, 'waitlist').mockResolvedValue(list);
  const remove = vi
    .spyOn(props.api, 'removeFromWaitlist')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ status: 'booked' });
  await mount(createElement(WaitlistSection, props));
  await act(async () => press(w.remove));
  expect(texts()).toContain(fill(w.removeAsk, { name: entry.name }));
  await act(async () => {
    const confirm = press(w.removeYes);
    await press(w.removeYes);
    await confirm;
  });
  expect(remove).toHaveBeenCalledTimes(1);
  expect(texts()).toContain(t.error.network);
  await act(async () => press(w.removeYes));
  expect(remove.mock.calls).toEqual(Array(2).fill(['org', 'removal', entry.id]));
  expect(texts()).not.toContain(t.error.network);
  expect(texts()).toContain(entry.name);
  expect(texts()).toContain(waitlistWords(t).booked);
  expect(texts()).toContain(t.clients.bonus.changed);
  expect(button(w.removeYes)).toBeUndefined();
  expect(button(w.book)).toBeUndefined();
});
