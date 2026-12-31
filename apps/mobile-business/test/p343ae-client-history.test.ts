import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { completedCount, type ClientVisit } from '../src/clients';
import { historyTitle, type HistoryEntry } from '../src/history';
import { DICTIONARIES } from '../src/i18n';
import { ClientHistory } from '../src/screens/ClientScreen';

const t = DICTIONARIES.pl;

it.each([
  ['service', 'service.deleted', 'Usunięto usługę'],
  ['membership', 'membership.removed', 'Usunięto osobę z zespołu'],
])('labels a removed %s without exposing its unresolved ID', (entityType, action, title) => {
  const change: HistoryEntry = {
    id: 'change',
    at: '2026-01-01T10:00:00Z',
    action,
    entityType,
    entityId: 'internal-id',
    entityName: null,
    actor: null,
    fields: null,
    date: null,
  };
  expect(historyTitle(change, t)).toBe(title);
});

type Control = { children?: ReactNode; a11yLabel?: string; onPress?: () => void };
const mounted = new Set<Control>();
function ControlStub(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return null;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  View: ({ children }: Control) => children,
  Text: ControlStub,
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Card: ({ children }: Control) => children,
  Button: ControlStub,
}));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');

it('pages through cancellations and old visits using only the service and staff names on each visit', () => {
  // Only the oldest visit refers to the deleted service and former staff member.
  const visits = Array.from({ length: 201 }, (_, i): ClientVisit => ({
    id: String(i),
    locationId: 'salon',
    start: new Date(Date.UTC(2020, 0, i + 1)).toISOString(),
    status: i % 2 ? 'cancelled' : 'completed',
    serviceName: i === 0 ? 'Dawny zabieg' : 'Cut ' + i,
    staffName: i === 0 ? 'Ewa' : 'Anna',
  }));
  visits.push(
    {
      ...visits[2]!,
      id: 'cancelled',
      start: '2100-01-01T12:00:00Z',
      status: 'cancelled',
      serviceName: 'Cancelled slot',
    },
    {
      ...visits[2]!,
      id: 'replacement',
      start: '2100-01-01T12:00:00Z',
      status: 'confirmed',
      serviceName: 'Replacement',
    },
  );
  expect(completedCount(visits, 'salon')).toBe(101);

  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  const more = () =>
    [...mounted].find((c) => c.a11yLabel === t.navigation.more + ': ' + t.clients.history);
  const texts = () => [...mounted].map((c) => React.Children.toArray(c.children).join(''));
  try {
    act(() =>
      root.render(
        createElement(ClientHistory, {
          visits,
          products: { purchases: [], totals: [] },
          locationId: 'salon',
          timeZone: 'Europe/Warsaw',
          locale: 'pl',
          t,
        }),
      ),
    );
    const first = texts();
    expect(first).toContain('Replacement · Anna');
    expect(first.indexOf('Replacement · Anna')).toBeLessThan(first.indexOf(t.clients.history));
    expect(first.indexOf('Cancelled slot · Anna')).toBeGreaterThan(
      first.indexOf(t.clients.history),
    );
    expect(first).not.toContain('Dawny zabieg · Ewa');
    for (let page = 1; page <= 10; page++) {
      const button = more();
      expect(button).toBeDefined();
      act(() => button!.onPress!());
    }
    expect(more()).toBeUndefined();
    const all = texts();
    expect(all.filter((s) => s.includes(' · '))).toEqual([
      'Replacement · Anna',
      'Cancelled slot · Anna',
      ...Array.from({ length: 200 }, (_, i) => 'Cut ' + (200 - i) + ' · Anna'),
      'Dawny zabieg · Ewa',
    ]);
    expect(all.filter((s) => s === t.clients.status.cancelled)).toHaveLength(101);
    expect(all.filter((s) => s === t.clients.status.confirmed)).toHaveLength(1);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
