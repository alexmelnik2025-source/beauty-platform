import { createElement, useEffect, useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { WaitlistSection } from '../src/screens/WaitlistSection';
import { Button } from '../src/ui';
import type { WaitlistEntry } from '../src/waitlist';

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
  date: '2026-10-25',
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
  createdAt: '2026-10-24T20:30:00Z',
  notifiedAt: null,
};
const t = DICTIONARIES.pl;

function loadedDay() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-25T10:00:00Z'));
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'waitlist');
  const onBook = vi.fn();
  let leave: (() => void) | void;
  // Render the loaded card. Run its lifetime effect, leaving background polling off on the server.
  vi.mocked(useState).mockReturnValueOnce([[row], vi.fn()]);
  vi.mocked(useEffect).mockImplementationOnce((effect) => {
    leave = effect();
  });
  renderToStaticMarkup(
    createElement(WaitlistSection, {
      api,
      t,
      date: row.date,
      today: row.date,
      timeZone: 'Europe/Warsaw',
      reload: 0,
      onBook,
      salon: {
        orgId: 'org',
        orgName: 'Org',
        locationId: 'loc',
        locationName: 'Salon',
        role: 'owner',
        city: 'Warsaw',
        currency: 'PLN',
      },
    }),
  );
  const book = vi.mocked(Button).mock.calls.find(([props]) => props.label === t.waitlist.book)![0]
    .onPress;
  return { book, read, onBook, leave: () => leave?.() };
}
afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

it('guards the booking action across taps and hands the refreshed contact to the visit form', async () => {
  const { book, read, onBook } = loadedDay();
  const current = { ...row, phone: '+48600123456' };
  const list = { from: row.date, items: [current] };
  let release!: () => void;
  read.mockReturnValue(
    new Promise((resolve) => {
      release = () => resolve(list);
    }),
  );
  const pending = book();
  await book();
  expect(read).toHaveBeenCalledTimes(1);
  release();
  await pending;
  expect(onBook.mock.calls).toEqual([[current]]);
});

it('allows retrying the selected card after a failed read without booking a vanished client', async () => {
  const { book, read, onBook } = loadedDay();
  read
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ from: row.date, items: [] });
  await book();
  await book();
  expect(read).toHaveBeenCalledTimes(2);
  expect(onBook).not.toHaveBeenCalled();
});

it.each(['offered', 'booked', 'next day', 'left screen'])(
  'keeps the form closed after %s',
  async (change) => {
    const { book, read, onBook, leave } = loadedDay();
    const status = change === 'offered' || change === 'booked' ? change : 'waiting';
    read.mockResolvedValue({ from: row.date, items: [{ ...row, status }] });
    const pending = book();
    if (change === 'next day') vi.setSystemTime(new Date('2026-10-25T23:00:00Z'));
    if (change === 'left screen') leave();
    await pending;
    expect(onBook).not.toHaveBeenCalled();
  },
);
