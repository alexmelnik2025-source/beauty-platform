import type { Page } from '@playwright/test';
import { auditBase, openAuditSalon } from './audit-business';

export const VISIT_DAY = '2027-01-12';
export const visitPath = '**' + auditBase + '/appointments/visit';

/** A visit of Anna with Ola that took place today and is paid. */
export const finishedVisit = {
  id: 'visit',
  version: 2,
  date: VISIT_DAY,
  time: '11:00',
  start: VISIT_DAY + 'T10:00:00Z',
  end: VISIT_DAY + 'T10:30:00Z',
  durationMinutes: 30,
  service: { id: 'cut', name: 'Combo', priceGrosze: 8000, durationMinutes: 30 },
  priceGrosze: 8000,
  discountGrosze: 0,
  staff: { id: 'staff', displayName: 'Ola' },
  customer: { id: 'anna', name: 'Anna' },
  status: 'completed',
  paidAt: (VISIT_DAY + 'T11:00:00Z') as string | null,
  paymentMethod: 'card' as string | null,
  tipGrosze: 0,
  note: null as string | null,
};

/** The calendar with this visit and everything its card reads; `current` is read at every request. */
export async function serveVisit(page: Page, current: () => typeof finishedVisit) {
  const base = '**' + auditBase;
  await page.clock.setFixedTime(new Date(VISIT_DAY + 'T12:00:00Z'));
  const reply = (url: string, json: () => unknown) =>
    page.route(url, (route) => route.fulfill({ json: json() }));
  await reply(base + '/calendar?*', () => ({
    from: VISIT_DAY,
    location: { timezone: 'Europe/Warsaw', currency: 'PLN' },
    staff: [],
    appointments: [current()],
  }));
  await reply(visitPath, current);
  await reply(visitPath + '/photos', () => ({ items: [] }));
  await reply(visitPath + '/products', () => ({ sales: [], totalGrosze: 0 }));
  await reply(base + '/products', () => ({ products: [] }));
  await reply(visitPath + '/reservations', () => ({ reservations: [], toHandGrosze: 0 }));
  await reply(visitPath + '/invib', () => ({ work: null, canAdd: false, why: 'no_account' }));
}

export async function openVisit(page: Page, url: string) {
  await openAuditSalon(page, url);
  await page.getByRole('button', { name: /Anna · Combo/ }).click();
}
