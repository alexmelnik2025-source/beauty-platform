import { createElement, type ReactNode } from 'react';
import { Pressable, type ViewProps } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import { calendarVisit } from '../src/calendarVisit';
import { DICTIONARIES, fill } from '../src/i18n';
import { VisitClientCard } from '../src/screens/VisitCards';
import { VisitsInTheWay } from '../src/VisitsInTheWay';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Modal: ({ children }: ViewProps) => children,
  ScrollView: ({ children }: ViewProps) => createElement('section', null, children),
  Pressable: vi.fn(({ children }: ViewProps) => children),
}));

const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

beforeEach(() => vi.clearAllMocks());

const customer = {
  id: '1',
  name: 'Олександра ' + 'Ковальчук'.repeat(12),
  phone: '+48500100200',
  email: 'client@example.com',
  birthdayToday: false,
};

it('keeps the full long name visible and labels its action separately from call and SMS', () => {
  const t = DICTIONARIES.uk;
  const onOpen = vi.fn();
  expect(render(createElement(VisitClientCard, { customer, t, onOpen }))).toContain(customer.name);
  const buttons = vi.mocked(Pressable).mock.calls.map(([props]) => props);
  expect(buttons).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        accessibilityLabel: t.clients.card + ': ' + customer.name,
        onPress: onOpen,
      }),
      expect.objectContaining({ accessibilityLabel: t.visit.call + ' ' + customer.phone }),
      expect.objectContaining({ accessibilityLabel: t.visit.sms }),
    ]),
  );
});

it('shows only the long name on a colleague’s visit', () => {
  const html = render(createElement(VisitClientCard, { customer, t: DICTIONARIES.pl }));
  expect(html).toContain(customer.name);
  expect(html.replace(/<[^>]*>/g, '')).toBe(customer.name);
  expect(Pressable).not.toHaveBeenCalled();
});

it('keeps a Warsaw visit current across local midnight until its exact end', () => {
  const visit = {
    start: '2026-12-31T23:45:00+01:00',
    end: '2027-01-01T00:15:00+01:00',
    status: 'confirmed' as const,
    awaitingApproval: false,
    paidAt: null,
    wishes: { mood: null, drink: null, note: null },
  };
  const current = (utc: string) => calendarVisit(visit, DICTIONARIES.pl, Date.parse(utc)).current;
  expect(current('2026-12-31T22:44:59Z')).toBe(false);
  expect(current('2026-12-31T22:45:00Z')).toBe(true);
  expect(current('2026-12-31T23:00:00Z')).toBe(true);
  expect(current('2026-12-31T23:14:59Z')).toBe(true);
  expect(current('2026-12-31T23:15:00Z')).toBe(false);
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'keeps both overlap actions reachable with large text in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    const b = t.blocks;
    const props = { t, onBlock: vi.fn(), onBack: vi.fn() };
    const html = render(createElement(VisitsInTheWay, { ...props, count: 12 }));
    expect(html).toContain(fill(b.visitsText, { count: '12' }));
    const scrollable = html.match(/<section>(.*?)<\/section>/s)?.[1];
    expect(scrollable).toBeDefined();
    expect(scrollable).toContain(b.blockAnyway);
    expect(scrollable).toContain(b.goBack);
    expect(render(createElement(VisitsInTheWay, props))).toContain(b.visitsTextUnknown);
  },
);
