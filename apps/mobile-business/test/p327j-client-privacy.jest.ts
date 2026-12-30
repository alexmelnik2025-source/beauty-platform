import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi, type CustomerDetail } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ClientScreen } from '../src/screens/ClientScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Props = { children?: ReactNode; label?: string };
const mockVisible = new Set<Props>();
function mockItem(props: Props) {
  const React = jest.requireActual<typeof import('react')>('react');
  React.useEffect(() => {
    mockVisible.add(props);
    return () => {
      mockVisible.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  View: mockItem,
  Text: mockItem,
  ScrollView: mockItem,
  Pressable: mockItem,
}));
jest.mock('../src/ui', () => ({
  ...jest.requireActual<object>('../src/ui'),
  Button: mockItem,
  Pressable: mockItem,
  Disclosure: mockItem,
}));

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
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const t = DICTIONARIES.pl;
const phone = '+48600000000';
const email = 'client@example.org';

it.each(['owner', 'manager', 'staff'] as const)(
  'shows only permitted contact and export controls for %s',
  async (role) => {
    const salon: SalonChoice = {
      role,
      orgId: 'org',
      locationId: 'loc',
      orgName: 'Studio',
      locationName: 'Salon',
      city: '',
      currency: 'PLN',
    };
    const api = new BusinessApi('', { get: async () => null, set: async () => {} });
    const hidden = role === 'staff';
    jest.spyOn(api, 'customer').mockResolvedValue({
      id: 'a',
      name: 'Anna',
      phone: hidden ? null : phone,
      email: hidden ? null : email,
      marketingConsent: null,
      visits: [],
      summary: { lastVisitAt: null },
      products: { purchases: [], totals: [] },
    } as unknown as CustomerDetail);
    jest.spyOn(api, 'customerTags').mockResolvedValue({ tags: [] });
    jest.spyOn(api, 'permissions').mockRejectedValue(new Error());
    jest.spyOn(api, 'guardClient').mockRejectedValue(new Error());
    jest.spyOn(api, 'loyaltyAccount').mockRejectedValue(new Error());
    await act(async () =>
      root.render(
        createElement(ClientScreen, {
          api,
          t,
          salon,
          id: 'a',
          locale: 'pl',
          timeZone: 'Europe/Warsaw',
          onBack: jest.fn(),
        }),
      ),
    );
    const labels = [...mockVisible].map((item) => item.label);
    const texts = [...mockVisible].map((item) => item.children);
    expect(texts).toContain(t.clients.contacts);
    expect(texts.includes(t.clients.contactsHidden)).toBe(hidden);
    expect(texts.includes(email)).toBe(!hidden);
    expect(labels.includes(t.visit.call + ' ' + phone)).toBe(!hidden);
    expect(labels.includes(t.visit.sms)).toBe(!hidden);
    expect(labels.includes(t.clientPrivacy.download)).toBe(role === 'owner');
    expect(labels.includes(t.clientPrivacy.erase)).toBe(role === 'owner');
  },
);
