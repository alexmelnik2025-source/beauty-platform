import { createElement, useEffect, useState, type ReactNode } from 'react';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { WaitlistSection } from '../src/screens/WaitlistSection';
import { Button } from '../src/ui';
import { waitlistOfDay, type WaitlistEntry } from '../src/waitlist';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState), useEffect: vi.fn(react.useEffect) };
});
vi.mock('../src/ui', async (original) => {
  const ui = await original<typeof import('../src/ui')>();
  return { ...ui, Button: vi.fn(ui.Button) };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const row: WaitlistEntry = {
  id: 'one',
  date: '2099-12-29',
  serviceId: 'cut',
  serviceName: 'Strzyżenie',
  staffId: null,
  staffName: null,
  name: 'Łucja',
  phone: null,
  email: 'lucja@example.org',
  autoBook: true,
  windowFrom: null,
  windowTo: null,
  offerTime: null,
  offerExpiresAt: null,
  status: 'waiting',
  createdAt: '2099-12-28T20:30:00Z',
  notifiedAt: null,
};
const t = DICTIONARIES.pl;

const offered: WaitlistEntry = {
  ...row,
  status: 'offered',
  offerTime: '15:00',
  offerExpiresAt: '2099-12-29T13:00:00Z',
};
const date = row.date;
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  role: 'owner' as const,
  city: 'Warsaw',
  currency: 'PLN',
};

function render(items: WaitlistEntry[], dictionary = t) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'waitlist');
  const onBook = vi.fn();
  const update = vi.fn();
  vi.mocked(useState).mockReturnValueOnce([items, update]);
  vi.mocked(useEffect).mockImplementationOnce((effect) => {
    const leave = effect();
    if (leave)
      onTestFinished(() => {
        leave();
      });
  });
  const html = renderToStaticMarkup(
    createElement(WaitlistSection, {
      api,
      t: dictionary,
      date,
      today: date,
      timeZone: 'Europe/Warsaw',
      reload: 0,
      onBook,
      salon,
      standalone: true,
    }),
  );
  return { read, onBook, update, html };
}
afterEach(() => {
  vi.clearAllMocks();
});

it('counts each offer once while keeping separate requests from the same client', () => {
  const other = { ...row, id: 'other' };
  expect(waitlistOfDay({ from: date, items: [offered, other, { ...offered }] }, date)).toEqual([
    offered,
    other,
  ]);
});

it.each(['offered', 'booked'] as const)(
  'a late %s row overrides a duplicate waiting row in either order',
  async (status) => {
    const { read, onBook, update } = render([row]);
    const current = { ...offered, status };
    let finish!: () => void;
    read.mockReturnValue(
      new Promise((resolve) => {
        finish = () => resolve({ from: date, items: [row, current] });
      }),
    );
    const book = vi.mocked(Button).mock.calls.find(([p]) => p.label === t.waitlist.book)![0]
      .onPress;
    const first = book();
    await book();
    expect(read).toHaveBeenCalledTimes(1);
    finish();
    await first;
    expect(onBook).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith([current]);
    expect(waitlistOfDay({ from: date, items: [current, row] }, date)).toEqual([current]);
  },
);

it.each(LOCALES)('shows zero without actions and keeps full accessible labels in %s', (locale) => {
  const dictionary = DICTIONARIES[locale];
  const empty = render([], dictionary).html;
  expect(empty).toContain('(0)');
  expect(empty).not.toContain('role="button"');
  expect(empty).not.toContain(dictionary.waitlist.hint);
  const name = 'Aleksandra'.repeat(6);
  const { html } = render([{ ...row, name, email: 'a'.repeat(60) + '@example.org' }], dictionary);
  expect(html).toContain(dictionary.waitlist.bookFor.replace('{name}', name));
  expect(html).toContain(dictionary.waitlist.remove + ': ' + name);
  expect(html).not.toContain('line-clamp');
});

it('rejects a missing request id before replacing the list and allows a retry', async () => {
  const { read, onBook, update } = render([row]);
  read
    .mockResolvedValueOnce({ from: date, items: [{ ...row, id: '' }] })
    .mockResolvedValueOnce({ from: date, items: [row] });
  const book = vi.mocked(Button).mock.calls.find(([p]) => p.label === t.waitlist.book)![0].onPress;
  await book();
  expect(update).not.toHaveBeenCalled();
  await book();
  expect(onBook.mock.calls).toEqual([[row]]);
});
