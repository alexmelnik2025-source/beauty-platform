import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AuditLog, BusinessApi } from '../src/api';
import type { HistoryEntry } from '../src/history';
import { DICTIONARIES } from '../src/i18n';
import { HistoryScreen } from '../src/screens/HistoryScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  role?: string;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityLiveRegion?: string;
  'aria-hidden'?: boolean;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  label?: string;
  onPress?: () => void;
  children?: ReactNode;
};
const controls = new Set<Control>();
function ControlNode(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  View: (props: Control) =>
    createElement(React.Fragment, null, createElement(ControlNode, props), props.children),
  Text: ControlNode,
  FlatList: (props: {
    data: HistoryEntry[];
    renderItem: (row: { item: HistoryEntry }) => ReactNode;
    ListHeaderComponent: ReactNode;
    ListEmptyComponent: ReactNode;
    ListFooterComponent: ReactNode;
  }) =>
    createElement(
      React.Fragment,
      null,
      props.ListHeaderComponent,
      props.data.length
        ? props.data.map((item) =>
            createElement(React.Fragment, { key: item.id }, props.renderItem({ item })),
          )
        : props.ListEmptyComponent,
      props.ListFooterComponent,
    ),
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: ControlNode,
  Heading: ControlNode,
  ErrorText: ControlNode,
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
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

const t = DICTIONARIES.en;
const entry: HistoryEntry = {
  id: '1',
  at: '2026-12-30T12:00:00Z',
  action: 'service.updated',
  entityType: 'service',
  entityId: null,
  entityName: 'Cut',
  actor: null,
  fields: null,
  date: null,
};
const first = { items: [entry], next: 'older' };
const older = { ...entry, id: '2', entityName: 'Wash', at: '2026-12-29T12:00:00Z' };
function screen() {
  const auditLog = vi.fn<BusinessApi['auditLog']>();
  const props = {
    api: { auditLog } as unknown as BusinessApi,
    salon: { orgId: 'org' } as SalonChoice,
    t,
    locale: 'en' as const,
    timeZone: 'Europe/Warsaw',
    onBack: vi.fn(),
  };
  return {
    auditLog,
    open: () => act(async () => root.render(createElement(HistoryScreen, props))),
  };
}
function pendingPage() {
  let resolve!: (page: AuditLog) => void;
  const promise = new Promise<AuditLog>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const button = (label: string) => [...controls].find((c) => c.label === label);
const loading = () => [...controls].find((c) => c.accessibilityRole === 'progressbar');
const rows = () =>
  [...controls].filter((c) => c.role === 'listitem').map((c) => c.accessibilityLabel);
async function doublePress(label: string) {
  const press = button(label)!.onPress!;
  await act(async () => {
    press();
    press();
  });
}

it('announces empty history only after a failed first read is retried successfully', async () => {
  const { auditLog, open } = screen();
  const retry = pendingPage();
  auditLog.mockRejectedValueOnce(new Error('Unavailable')).mockReturnValueOnce(retry.promise);
  await open();
  expect([...controls].some((c) => c.children === t.history.empty)).toBe(false);
  await doublePress(t.retry);
  expect(auditLog.mock.calls.map((call) => call[1])).toEqual([undefined, undefined]);
  expect(loading()?.accessibilityLabel).toBe(t.loading);
  expect(button(t.retry)).toBeUndefined();
  expect([...controls].some((c) => c.children === t.history.empty)).toBe(false);
  await act(async () => retry.resolve({ items: [], next: null }));
  expect(loading()).toBeUndefined();
  expect([...controls]).toContainEqual(
    expect.objectContaining({
      role: 'status',
      accessibilityLiveRegion: 'polite',
      children: t.history.empty,
    }),
  );
  expect(button('ⓘ')).toBeUndefined();
});

it('advances past an empty page and stops on a repeated cursor without losing new rows', async () => {
  const { auditLog, open } = screen();
  auditLog
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce({ items: [], next: 'last' })
    .mockResolvedValueOnce({ items: [older], next: 'last' });
  await open();
  await doublePress(t.history.more);
  expect(rows()).toEqual([expect.stringContaining('Cut')]);
  await doublePress(t.history.more);
  expect(auditLog.mock.calls.map((call) => call[1])).toEqual([undefined, 'older', 'last']);
  expect(rows()).toEqual([expect.stringContaining('Cut'), expect.stringContaining('Wash')]);
  expect(button(t.history.more)).toBeUndefined();
});

it('keeps visible rows during a network failure and retries the failed third page once', async () => {
  const { auditLog, open } = screen();
  const retry = pendingPage();
  auditLog
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce({ items: [older], next: 'third' })
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockReturnValueOnce(retry.promise);
  await open();
  await doublePress(t.history.more);
  const shown = rows();
  expect(shown).toHaveLength(2);
  await doublePress(t.history.more);
  expect(rows()).toEqual(shown);
  expect(button(t.history.more)).toBeUndefined();
  await doublePress(t.retry);
  expect(rows()).toEqual(shown);
  expect(loading()?.accessibilityLabel).toBe(t.loading);
  expect(auditLog.mock.calls.map((call) => call[1])).toEqual([
    undefined,
    'older',
    'third',
    'third',
  ]);
  await act(async () =>
    retry.resolve({ items: [{ ...older, id: '3', entityName: 'Style' }], next: null }),
  );
  expect(rows()).toEqual([...shown, expect.stringContaining('Style')]);
  expect(loading()).toBeUndefined();
  expect(button(t.retry)).toBeUndefined();
});

it('discards an older page that arrives after closing and allows a fresh read on return', async () => {
  const { auditLog, open } = screen();
  const late = pendingPage();
  auditLog
    .mockResolvedValueOnce(first)
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce({ items: [older], next: null });
  await open();
  await doublePress(t.history.more);
  await act(async () => root.render(null));
  expect(auditLog.mock.calls[1]![3]?.aborted).toBe(true);
  await act(async () => late.resolve({ items: [{ ...older, entityName: 'Stale' }], next: null }));
  await open();
  expect(rows()).toEqual([expect.stringContaining('Cut')]);
  await doublePress(t.history.more);
  expect(rows()).toEqual([expect.stringContaining('Cut'), expect.stringContaining('Wash')]);
  expect(auditLog).toHaveBeenCalledTimes(3);
});

it('reads an unknown change with long entity and actor names once and allows both lines to wrap', async () => {
  const { auditLog, open } = screen();
  const entityName = 'Extended service '.repeat(30).trim();
  const name = 'Alexandra '.repeat(40).trim();
  auditLog.mockResolvedValueOnce({
    items: [{ ...entry, action: 'future.action', entityName, actor: { id: 'a', name } }],
    next: null,
  });
  await open();
  const texts = [...controls].filter((c) => c['aria-hidden']);
  expect(texts.map((c) => c.children)).toEqual([
    `${t.history.otherChange}: ${entityName}`,
    expect.stringContaining(name + ' · '),
  ]);
  for (const text of texts) {
    expect(text.numberOfLines).toBeUndefined();
    expect(text.allowFontScaling).not.toBe(false);
  }
  expect(rows()).toEqual([texts.map((c) => c.children).join('. ')]);
});
