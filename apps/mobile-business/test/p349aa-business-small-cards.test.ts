import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { OrderCard } from '../src/screens/OrderCard';
import { StaffLanguagesField } from '../src/screens/StaffLanguagesField';
import { VisitClientCard } from '../src/screens/VisitCards';
import type { Specialist } from '../src/team';

vi.mock('react-native', async () => {
  const native = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...native,
    // Keep component styles inline so the wrapping rules can be checked without generated class names.
    StyleSheet: { ...native.StyleSheet, create: (styles: object) => styles },
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  };
});
vi.mock('../src/screens/ShippingOrderRow', async () => ({
  OrdersBusy: (await import('react')).createContext(false),
}));
vi.mock('../src/screens/OrderSheet', () => ({ OrderPhoto: () => null }));

const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const render = (node: ReactNode) =>
  renderToStaticMarkup(createElement('div', { style: { width: 320, fontSize: '200%' } }, node));
const t = DICTIONARIES.en;
const name = 'Aleksandra ' + 'Kowalska-Nowak'.repeat(10);

it('shows only the walk-in description even when opening clients is allowed', () => {
  const html = render(createElement(VisitClientCard, { customer: null, t, onOpen: vi.fn() }));
  expect(html.replace(/<[^>]*>/g, '')).toBe(t.day.walkIn);
  expect(html).not.toContain('role="button"');
});

it.each([null, 'long-address@' + 'salon'.repeat(10) + '.pl'])(
  'keeps one shrinkable client button without a phone (email: %s)',
  (email) => {
    const customer = { id: '1', name, phone: null, email, birthdayToday: false };
    const html = render(createElement(VisitClientCard, { customer, t, onOpen: vi.fn() }));
    expect(html.match(/role="button"/g)).toHaveLength(1);
    expect(html).toContain(`aria-label="${t.clients.card}: ${name}"`);
    expect(html).toContain('>' + (email ?? t.visit.contactsHidden) + '<');
    expect(html).toContain('flex-wrap:wrap');
    expect(html).toContain('flex-shrink:1');
  },
);

it.each(['', 'Odżywka regenerująca '.repeat(12).trim()])(
  'announces only the completed status and available product at 200%% (%s)',
  (product) => {
    const html = render(
      createElement(OrderCard, {
        api: {} as BusinessApi,
        client: '',
        product,
        detail: '',
        label: '',
        action: 'Collect',
        finished: 'Collected',
        onPress: vi.fn(),
      }),
    );
    const summary = product ? 'Collected · ' + product : 'Collected';
    expect(html).toContain(`aria-label="${summary}"`);
    expect(html).toContain('>Collected<');
    expect(html).not.toContain('>Collect<');
    if (product) expect(html).toContain('>' + product + '<');
    expect(html).toContain('flex-wrap:wrap');
    expect(html).toContain('flex-basis:100%');
  },
);

it.each([
  { languages: [], codes: '—', suffix: '' },
  { languages: ['xx'], codes: '—', suffix: '' },
  { languages: ['xx', 'uk', 'pl'], codes: 'PL UA', suffix: ' · Speaks: Polish, Ukrainian' },
])(
  'wraps the language toggle and omits unknown codes from its label for $languages',
  ({ languages, codes, suffix }) => {
    const staff = { id: '1', displayName: name, languages } as Specialist;
    const html = render(
      createElement(StaffLanguagesField, {
        locale: 'en',
        staff,
        t,
        onSave: vi.fn(),
      }),
    );
    expect(html).toContain(`aria-label="${name} · ${t.team.languages}${suffix}"`);
    expect(html).toContain('>' + codes + '<');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('flex-wrap:wrap');
    expect(html).toContain('flex-shrink:1');
  },
);
