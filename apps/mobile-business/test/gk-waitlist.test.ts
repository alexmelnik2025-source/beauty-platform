import { createElement, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { BusinessApi } from '../src/api';
import { WaitlistSection } from '../src/screens/WaitlistSection';
import type { WaitlistEntry } from '../src/waitlist';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState) };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const row: WaitlistEntry = {
  id: 'ola',
  date: '2026-12-01',
  name: 'Ola',
  serviceId: 'cut',
  serviceName: 'Cut',
  staffId: null,
  staffName: null,
  autoBook: true,
  windowFrom: null,
  windowTo: null,
  offerTime: null,
  offerExpiresAt: null,
  phone: null,
  email: '',
  status: 'waiting',
  createdAt: '2026-12-01T10:00:00Z',
  notifiedAt: null,
};
const props = {
  api: new BusinessApi('', { get: vi.fn(), set: vi.fn() }),
  t: DICTIONARIES.en,
  salon: {
    orgId: 'org',
    orgName: 'Org',
    locationId: 'loc',
    locationName: 'Salon',
    city: 'Warsaw',
    currency: 'PLN',
    role: 'manager' as const,
  },
  date: row.date,
  today: row.date,
  timeZone: 'Europe/Warsaw',
  reload: 0,
  onBook: vi.fn(),
};

it('a waitlist row without contact details exposes only named booking and removal actions', () => {
  vi.mocked(useState).mockReturnValueOnce([[row], vi.fn()]);
  const html = renderToStaticMarkup(createElement(WaitlistSection, props));
  expect(html.match(/role="button"/g)).toHaveLength(2);
  expect(html).toContain(props.t.waitlist.bookFor.replace('{name}', row.name));
  expect(html).toContain(props.t.waitlist.remove + ': ' + row.name);
});

it('a specialist cannot mount waitlist controls even if a caller opens the section directly', () => {
  const html = renderToStaticMarkup(
    createElement(WaitlistSection, {
      ...props,
      salon: { ...props.salon, role: 'staff' },
    }),
  );
  expect(html).toBe('');
});
