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

async function openCard(
  role: SalonChoice['role'],
  fields: Pick<CustomerDetail, 'phone' | 'email' | 'marketingConsent'>,
) {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  jest.spyOn(api, 'customer').mockResolvedValue({
    id: 'a',
    name: 'Anna',
    ...fields,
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
        salon: {
          role,
          orgId: 'org',
          locationId: 'loc',
          orgName: 'Studio',
          locationName: 'Salon',
          city: '',
          currency: 'PLN',
        },
        id: 'a',
        locale: 'pl',
        timeZone: 'Europe/Warsaw',
        onBack: jest.fn(),
      }),
    ),
  );
  const labels = [...mockVisible].map((item) => item.label);
  const texts = [...mockVisible].map((item) =>
    Array.isArray(item.children) ? item.children.join('') : item.children,
  );
  return { labels, texts };
}

it.each([phone, null])(
  'keeps staff access read-only with visible email and phone %s',
  async (number) => {
    const { labels, texts } = await openCard('staff', {
      phone: number,
      email,
      marketingConsent: null,
    });
    expect(texts).toContain(email);
    expect(texts).not.toContain(t.clients.contactsHidden);
    expect(texts.join(' ')).not.toContain(t.clients.marketing);
    expect(labels.filter((label) => label?.startsWith(t.visit.call + ' '))).toEqual(
      number ? [t.visit.call + ' ' + number] : [],
    );
    expect(labels.includes(t.visit.sms)).toBe(number !== null);
    expect(labels).not.toContain(t.clientCard.edit);
    expect(labels).not.toContain(t.clientPrivacy.download);
    expect(labels).not.toContain(t.clientPrivacy.erase);
  },
);

it.each([true, false])(
  'shows an explicit marketing decision (%s) to a manager',
  async (marketingConsent) => {
    const { texts } = await openCard('manager', { phone, email, marketingConsent });
    expect(texts).toContain(
      t.clients.marketing + ': ' + (marketingConsent ? t.clients.yes : t.clients.no),
    );
  },
);
