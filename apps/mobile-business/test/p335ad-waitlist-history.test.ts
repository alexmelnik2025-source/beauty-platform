import { createElement, useEffect, useState, type ReactNode } from 'react';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { ApiError, BusinessApi, type AuditLog, type SalonWaitlist } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { HistoryScreen, SalonReadCache } from '../src/screens/HistoryScreen';
import { WaitlistSection } from '../src/screens/WaitlistSection';
import { Button } from '../src/ui';

vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
}));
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

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const t = DICTIONARIES.ru;
const date = '2099-12-31';
const entry = {
  id: 'one',
  date,
  status: 'waiting',
  name: 'Anna Maria Kowalska',
  serviceId: 'cut',
  serviceName: 'Cut',
  createdAt: '2099-12-30T10:00:00Z',
  email: 'anna@example.org',
  phone: null,
  staffId: null,
  staffName: null,
  windowFrom: null,
  windowTo: null,
  offerTime: null,
  offerExpiresAt: null,
  notifiedAt: null,
  autoBook: false,
} satisfies SalonWaitlist['items'][number];

function setup() {
  return {
    api: new BusinessApi('', { get: vi.fn(), set: vi.fn() }),
    t,
    timeZone: 'Europe/Warsaw',
    salon: {
      orgId: 'org',
      orgName: 'Org',
      locationId: 'loc',
      locationName: 'Salon',
      role: 'owner' as const,
      city: 'Warsaw',
      currency: 'PLN',
    },
  };
}

// Run the screen lifetime during server rendering and allow leaving before a read settles.
function lifetime() {
  let cleanup: ReturnType<Parameters<typeof useEffect>[0]>;
  vi.mocked(useEffect).mockImplementationOnce((effect) => {
    cleanup = effect();
  });
  const leave = () => {
    cleanup?.();
    cleanup = undefined;
  };
  onTestFinished(leave);
  return leave;
}

function card() {
  const props = setup();
  const read = vi.spyOn(props.api, 'waitlist');
  const onBook = vi.fn();
  const leave = lifetime();
  vi.mocked(useState).mockReturnValueOnce([[entry], vi.fn()]);
  const html = renderToStaticMarkup(
    createElement(WaitlistSection, { ...props, date, today: date, reload: 0, onBook }),
  );
  const book = vi.mocked(Button).mock.calls.find(([p]) => p.label === t.waitlist.book)![0].onPress;
  return { read, onBook, leave, book, html };
}

it.each([
  { name: ' ' },
  { serviceId: undefined },
  { serviceName: null },
  { email: {} },
  { phone: 42 },
  { staffName: {} },
])('keeps malformed contact or service data out of the visit form %#', async (patch) => {
  const { read, onBook, book } = card();
  read
    .mockResolvedValueOnce({ from: date, items: [{ ...entry, ...patch }] } as SalonWaitlist)
    .mockResolvedValueOnce({ from: date, items: [entry] });
  await book();
  expect(onBook).not.toHaveBeenCalled();
  await book();
  expect(onBook.mock.calls).toEqual([[entry]]);
});

it('ignores double booking taps and a late response after leaving', async () => {
  const { read, onBook, book, leave, html } = card();
  expect(html).toContain(fill(t.waitlist.bookFor, { name: entry.name }));
  expect(html).toContain(t.waitlist.remove + ': ' + entry.name);
  let finish!: () => void;
  read.mockReturnValue(
    new Promise((resolve) => {
      finish = () => resolve({ from: date, items: [entry] });
    }),
  );
  const pending = book();
  await book();
  expect(read).toHaveBeenCalledTimes(1);
  leave();
  finish();
  await pending;
  expect(onBook).not.toHaveBeenCalled();
});

function history() {
  const props = setup();
  const fetch = vi.spyOn(props.api, 'auditLog');
  const read = vi.spyOn(SalonReadCache.prototype, 'read');
  function mount() {
    const leave = lifetime();
    vi.mocked(useEffect).mockImplementationOnce((effect) => {
      effect();
    });
    const html = renderToStaticMarkup(
      createElement(HistoryScreen, { ...props, locale: 'ru', onBack: vi.fn() }),
    );
    return { leave, html, result: read.mock.results.at(-1)!.value };
  }
  return { fetch, mount };
}

it('retries a blank history cursor instead of caching an unusable More button', async () => {
  const { fetch, mount } = history();
  fetch
    .mockResolvedValueOnce({ items: [], next: '   ' })
    .mockResolvedValueOnce({ items: [], next: null });
  await expect(mount().result).rejects.toBeInstanceOf(ApiError);
  await mount().result;
  expect(mount().html).toContain(t.history.empty);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('keeps history and its accessible label unchanged after leaving during pagination', async () => {
  const { fetch, mount } = history();
  const change = {
    id: 'a',
    at: '2026-12-31T12:00:00Z',
    action: 'service.updated',
    entityName: 'Cut',
    actor: null,
    entityType: 'service',
    entityId: null,
    date: null,
    fields: null,
  };
  let finish!: () => void;
  fetch.mockResolvedValueOnce({ items: [change], next: 'a' }).mockReturnValueOnce(
    new Promise<AuditLog>((resolve) => {
      finish = () => resolve({ items: [{ ...change, id: 'b', entityName: 'Late' }], next: null });
    }),
  );
  await mount().result;
  const { html, leave } = mount();
  expect(html).toContain(t.history.actions['service.updated'] + ': Cut. ' + t.history.system);
  const more = vi.mocked(Button).mock.calls.find(([p]) => p.label === t.history.more)![0].onPress;
  more();
  more();
  expect(fetch).toHaveBeenCalledTimes(2);
  leave();
  finish();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(mount().html).not.toContain('Late');
});
