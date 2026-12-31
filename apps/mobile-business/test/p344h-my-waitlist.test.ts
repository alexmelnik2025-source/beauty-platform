import { act, createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi, type MyWaitlist } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { canTake, timesForClient } from '../src/myWaitlist';
import { MyWaitlistScreen } from '../src/screens/MyWaitlistScreen';

const { container, text, loading } = vi.hoisted(() => ({
  container: ({ children }: { children: ReactNode }) => children,
  text: vi.fn((_props: { role?: string; children: ReactNode }) => null),
  loading: vi.fn(() => null),
}));
vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  ScrollView: container,
  View: container,
  Text: text,
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: () => null,
  Heading: () => null,
  ErrorText: text,
  LoadingCards: loading,
}));
vi.mock('../src/screens/WaitlistSection', () => ({ WaitlistContacts: () => null }));

it('announces an empty first response only after the specialist list finishes loading', async () => {
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = await vi.importActual<{
    createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
  }>('react-dom/client');
  const root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const reply = Promise.withResolvers<MyWaitlist>();
  vi.spyOn(api, 'myWaitlist').mockReturnValue(reply.promise);
  const availability = vi
    .spyOn(api, 'availability')
    .mockRejectedValue(new Error('Unexpected lookup'));
  const t = DICTIONARIES.ru;
  try {
    await act(async () =>
      root.render(
        createElement(MyWaitlistScreen, {
          api,
          t,
          locale: 'ru',
          timeZone: 'Europe/Warsaw',
          staffId: 'staff',
          salon: {
            orgId: 'org',
            orgName: 'Org',
            locationId: 'loc',
            locationName: 'Salon',
            city: 'Warsaw',
            currency: 'PLN',
            role: 'staff',
          },
          canBook: true,
          onBooked: vi.fn(),
          onBack: vi.fn(),
        }),
      ),
    );
    expect(loading).toHaveBeenCalled();
    expect(text).not.toHaveBeenCalled();
    loading.mockClear();
    await act(async () => reply.resolve({ items: [] }));
    expect(loading).not.toHaveBeenCalled();
    expect(text.mock.calls.map(([p]) => [p.role, p.children])).toEqual([
      ['status', t.mySpace.nobodyWaits],
    ]);
    expect(availability).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('does not offer a notified client who still needs a phone number', () => {
  expect(canTake({ status: 'notified', needsPhone: true })).toBe(false);
});

it('rejects fractional visit lengths even without a requested time window', () => {
  expect(timesForClient([{ time: '10:00' }], { windowFrom: null, windowTo: null }, 15.5)).toEqual(
    [],
  );
});
