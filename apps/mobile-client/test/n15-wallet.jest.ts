import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { ClientLoyaltyCard } from '../src/api';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { BonusesView } from '../src/screens/BonusesView';
import { walletWords } from '../src/screens/walletWords';

/** N15: the wallet by salon, what goes off and what is kept, and the history with filters. */
const mockText = jest.fn((_props: object) => null);
const mockPress = jest.fn((props: { children?: ReactNode }) => props.children);
jest.mock('react-native', () => ({
  Platform: { OS: 'web', select: (choices: { default: unknown }) => choices.default },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children?: ReactNode }) => children,
  Text: (props: object) => mockText(props),
}));
jest.mock('../src/screens/useLargeText', () => ({ useLargeText: () => false }));
jest.mock('../src/screens/ReferralCard', () => ({ ReferralCard: () => null }));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: { children: ReactNode }) => children,
  Button: (props: object) => mockPress({ ...props }),
  Pressable: (props: { children?: ReactNode }) => mockPress(props),
}));

const t = DICTIONARIES.pl;
const w = walletWords.pl;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers().setSystemTime(new Date('2027-01-02T10:00:00Z'));
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const entry = (id: string, points: number, createdAt: string, extra: object = {}) => ({
  id,
  type: points > 0 ? 'earn' : 'redeem',
  points,
  balanceAfter: 0,
  serviceName: null,
  appointmentId: null,
  expiresAt: null,
  createdAt,
  ...extra,
});
function salon(name: string, extra: object = {}): ClientLoyaltyCard {
  const history = [
    entry('a', 11, '2027-01-01T12:00:00Z', { appointmentId: 'v1', serviceName: 'Strzyżenie' }),
    entry('b', -30, '2026-12-14T12:00:00Z'),
    entry('c', 20, '2026-12-08T12:00:00Z'),
  ];
  return {
    organization: { id: name, name },
    bookingSlug: name.toLowerCase(),
    brandColor: '#0B6B66',
    enabled: true,
    mode: 'points',
    currency: 'PLN',
    balance: 64,
    lifetimeEarned: 64,
    earning: { cashbackPercent: 5 },
    spending: { percent: 30, minimumBalance: 0, missing: 0, partly: false },
    coupons: [],
    bonuses: [],
    tier: null,
    history,
    accounts: [
      {
        currency: 'PLN',
        balance: 64,
        lifetimeEarned: 64,
        missing: 0,
        reserved: 30,
        reservedFor: [
          { appointmentId: 'v9', amount: 30, date: '2027-01-05', serviceName: 'Broda' },
        ],
        expiring: { amount: 12, date: '2027-01-10' },
        history,
        ...extra,
      },
    ],
  } as unknown as ClientLoyaltyCard;
}
const onBook = jest.fn();
const onOpenVisit = jest.fn();
async function show(items: ClientLoyaltyCard[]) {
  await act(async () =>
    root.render(createElement(BonusesView, { t, locale: 'pl', items, onBook, onOpenVisit })),
  );
}
type Props = Record<string, unknown> & { children?: unknown; onPress: () => void };
const plain = (value: unknown) => String(value).replace(/\s/g, ' ');
const texts = () =>
  (mockText.mock.calls as unknown as [Props][]).map(([p]) => plain([p.children].flat().join('')));
const press = async (label: RegExp) => {
  const control = (mockPress.mock.calls as unknown as [Props][]).findLast(([p]) =>
    label.test(plain(p.accessibilityLabel ?? p.a11yLabel ?? p.label)),
  );
  if (!control) throw new Error(`No control ${label}`);
  mockText.mockClear();
  mockPress.mockClear();
  await act(async () => control[0].onPress());
};

describe('several salons', () => {
  it('shows a card of each, what goes off soon, and opens the page of one', async () => {
    await show([
      salon('Gestalt'),
      salon('Mokotow', { expiring: { amount: 5, date: '2027-06-01' } }),
    ]);
    expect(texts()).toEqual(expect.arrayContaining(['Gestalt', 'Mokotow', '64 zł']));
    expect(texts()).toContain('12 zł wygasa 10 stycznia');
    // Half a year away: it is said on the page of the salon, not in the list.
    expect(texts().join()).not.toContain('1 czerwca');
    expect(texts()).not.toContain(w.reserved);

    await press(/^Gestalt, 64 zł/);
    expect(texts()).not.toContain('Mokotow');
    expect(texts()).toEqual(
      expect.arrayContaining([
        w.reserved,
        'na wizytę 5 stycznia · Broda',
        w.expiring,
        '10 stycznia',
      ]),
    );
    await press(/^Zarezerwowane, .*30 zł$/);
    expect(onOpenVisit).toHaveBeenCalledWith('v9');
  });

  it('books from the line about what goes off', async () => {
    await show([salon('Gestalt'), salon('Mokotow', { expiring: null })]);
    await press(/^Umów się: Gestalt$/);
    expect(onBook).toHaveBeenCalledWith('gestalt', 'Gestalt');
  });
});

describe('the history', () => {
  it('goes by month, filters what came and what went, and opens the visit', async () => {
    await show([salon('Gestalt')]);
    await press(/Pokaż historię/);
    expect(texts()).toEqual(expect.arrayContaining(['Styczeń', 'Grudzień 2026']));
    expect(texts()).toEqual(expect.arrayContaining(['+11 zł', '-30 zł', '+20 zł', w.tapVisit]));
    // A row that stays is not drawn again, so each answer is read after the other filter.
    await press(/^Wydane$/);
    expect(texts()).not.toContain('Styczeń');
    await press(/^Otrzymane$/);
    expect(texts()).toContain('+11 zł');
    expect(texts()).toContain('+20 zł');
    await press(/^Wydane$/);
    expect(texts()).toContain('-30 zł');
    expect(texts()).not.toContain('+20 zł');
    await press(/^Wszystko$/);
    await press(/Strzyżenie.*\+11 zł$/);
    expect(onOpenVisit).toHaveBeenCalledWith('v1');
  });
  it('says so when nothing was spent', async () => {
    await show([salon('Gestalt', { history: [entry('a', 11, '2027-01-01T12:00:00Z')] })]);
    await press(/Pokaż historię/);
    await press(/^Wydane$/);
    expect(texts()).toContain(w.noEntries);
  });
});

it('says nothing about dates when an older server does not', async () => {
  await show([
    salon('Gestalt', { reserved: undefined, reservedFor: undefined, expiring: undefined }),
  ]);
  expect(texts()).toContain('64 zł');
  expect(texts()).not.toContain(w.reserved);
  expect(texts()).not.toContain(w.expiring);
});

it('has the words with the same blanks in every language', () => {
  for (const locale of LOCALES) {
    const words = walletWords[locale];
    expect(fill(words.expires, { amount: '1', date: '2' })).toMatch(/1.*2|2.*1/);
    expect(words.reservedFor).toContain('{date}');
  }
});
