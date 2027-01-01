import React, { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type AuditLog } from '../src/api';
import type { HistoryEntry } from '../src/history';
import { DICTIONARIES } from '../src/i18n';
import { HistoryScreen } from '../src/screens/HistoryScreen';

type ListProps = {
  data: HistoryEntry[];
  renderItem: (row: { item: HistoryEntry }) => ReactNode;
  ListHeaderComponent: ReactNode;
  ListEmptyComponent: ReactNode;
  ListFooterComponent: ReactNode;
};
let list: ListProps;
type Control = {
  label?: string;
  onPress?: () => void;
  role?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  style?: { flexDirection?: string; flexWrap?: string };
  numberOfLines?: number;
};
const controls = new Set<Control>();
function Node(props: Control) {
  React.useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : (props.children ?? null);
}

vi.mock('react-native', () => ({
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  StyleSheet: { create: (styles: object) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 1 }),
  View: Node,
  Text: Node,
  FlatList: (props: ListProps) => {
    list = props;
    // Render only the last row, as when scrolled to the bottom of a long list.
    const item = props.data.at(-1);
    return createElement(
      React.Fragment,
      null,
      props.ListHeaderComponent,
      item ? props.renderItem({ item }) : props.ListEmptyComponent,
      props.ListFooterComponent,
    );
  },
}));
vi.mock('../src/ui', () => ({ colors: {}, Button: Node, Heading: Node, ErrorText: Node }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {}, innerWidth: 320 });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.ru;
const h = t.history;
const button = (label: string) => [...controls].find((c) => c.label === label);
const status = () => [...controls].find((c) => c.role === 'status')?.children;
const row = () => [...controls].find((c) => c.role === 'listitem');
function entry(index: number): HistoryEntry {
  return {
    id: String(index),
    at: new Date(Date.UTC(2026, 11, 31, 12, 0, -index)).toISOString(),
    action: 'service.updated',
    entityName: 'Service ' + index,
    entityType: 'service',
    entityId: null,
    actor: null,
    fields: null,
    date: null,
  };
}
function setup() {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const auditLog = vi.spyOn(api, 'auditLog');
  const salon = {
    orgId: 'a',
    orgName: 'A',
    locationId: 'loc',
    locationName: 'Salon',
    role: 'owner' as const,
    city: 'Warsaw',
    currency: 'PLN',
  };
  const open = (choice = salon) =>
    act(async () =>
      root.render(
        createElement(HistoryScreen, {
          api,
          salon: choice,
          t,
          locale: 'ru',
          timeZone: 'Europe/Warsaw',
          onBack: vi.fn(),
        }),
      ),
    );
  return { auditLog, open, salon };
}

it('keeps the new salon empty when the previous first page arrives late, then reloads the old salon', async () => {
  const { auditLog, open, salon } = setup();
  let resolve!: (page: AuditLog) => void;
  const late = new Promise<AuditLog>((done) => {
    resolve = done;
  });
  auditLog
    .mockReturnValueOnce(late)
    .mockResolvedValueOnce({ items: [], next: null })
    .mockResolvedValueOnce({ items: [entry(2)], next: null });
  await open();
  expect(status()).toBeUndefined();
  const other = { ...salon, orgId: 'b', locationId: 'b' };
  await open(other);
  expect(auditLog.mock.calls[0]![3]?.aborted).toBe(true);
  expect(status()).toBe(h.empty);
  await act(async () => resolve({ items: [entry(1)], next: 'stale' }));
  expect(status()).toBe(h.empty);
  expect(row()).toBeUndefined();
  expect(button(h.more)).toBeUndefined();
  await open();
  expect(auditLog.mock.calls.map(([org]) => org)).toEqual(['a', 'b', 'a']);
  expect(row()?.accessibilityLabel).toContain('Service 2');
  expect(status()).toBeUndefined();
});

it('restores a thousand changes in order and resumes from the cached cursor after reopening', async () => {
  const { auditLog, open } = setup();
  const items = Array.from({ length: 1001 }, (_, index) => entry(index));
  auditLog.mockImplementation(async (_, cursor) => {
    const start = Number(cursor ?? 0);
    const end = start + 50;
    return { items: items.slice(start, end), next: end < items.length ? String(end) : null };
  });
  await open();
  for (let page = 1; page < 20; page++) {
    await act(async () => button(h.more)!.onPress!());
  }
  expect(list.data).toHaveLength(1000);
  await act(async () => root.render(null));
  await open();
  expect(auditLog).toHaveBeenCalledTimes(20);
  expect(row()?.accessibilityLabel).toContain('Service 999');
  await act(async () => button(h.more)!.onPress!());
  expect(auditLog.mock.calls.at(-1)?.[1]).toBe('1000');
  expect(list.data.map((item) => item.id)).toEqual(items.map((item) => item.id));
  expect(row()?.accessibilityLabel).toContain('Service 1000');
  expect(button(h.more)).toBeUndefined();
});

it('shows a nameless inherited action as a generic change and lets header controls wrap at 320 px', async () => {
  const { auditLog, open } = setup();
  auditLog.mockResolvedValueOnce({
    items: [{ ...entry(0), action: 'constructor', entityName: null }],
    next: null,
  });
  await open();
  expect(row()?.accessibilityLabel).toContain(h.otherChange + '. ' + h.system);
  expect(row()?.accessibilityLabel).not.toContain('constructor');
  expect([...controls].some((c) => c.children === h.otherChange)).toBe(true);
  const actions = [...controls].find((c) => c.style?.flexDirection === 'row');
  expect(actions?.style?.flexWrap).toBe('wrap');
  expect(button(h.back)).toBeDefined();
  await act(async () => button('ⓘ')!.onPress!());
  const hint = [...controls].find((c) => c.children === h.hint);
  expect(hint).toBeDefined();
  expect(hint?.numberOfLines).toBeUndefined();
});
