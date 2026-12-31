import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, type ReactNode } from 'react';
import { newCustomerBody, contactsChange } from '../src/clientContacts';
import { ClientContactsFields } from '../src/screens/ClientContactsFields';
import type { BusinessApi, CustomerDetail } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ClientsScreen } from '../src/screens/ClientsScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type NodeProps = {
  children?: ReactNode;
  accessibilityLabel?: string;
  onChangeText?: (text: string) => void;
  onSubmitEditing?: () => void;
};
let header: NodeProps[];
function collect(node: ReactNode) {
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement<NodeProps>(child)) return;
    header.push(child.props);
    collect(child.props.children);
  });
}
let rows: unknown;
const fields: NodeProps[] = [];
vi.mock('../src/formFields', () => ({
  FormField: (props: NodeProps) => {
    fields.push(props);
    return null;
  },
}));
vi.mock('react-native', async () => {
  const children = ({ children }: NodeProps) => children;
  return {
    ...(await vi.importActual<object>('react-native-web')),
    View: children,
    Text: () => null,
    Pressable: () => null,
    BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
    useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2, scale: 1 }),
    FlatList: ({
      ListHeaderComponent,
      data,
    }: {
      ListHeaderComponent: ReactNode;
      data: unknown;
    }) => {
      rows = data;
      header = [];
      collect(ListHeaderComponent);
      return null;
    },
  };
});
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers();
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const t = DICTIONARIES.en;
const c = t.clients;
async function mount(overrides: object) {
  const api = {
    customers: async () => [],
    customerTags: async () => ({ tags: [] }),
    customerSegments: async () => ({}),
    ...overrides,
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(ClientsScreen, {
        api,
        t,
        locale: 'en',
        salon: { orgId: 'org', role: 'owner' } as SalonChoice,
        timeZone: 'Europe/Warsaw',
        onBack: vi.fn(),
      }),
    ),
  );
}
const input = () => header.find((p) => p.accessibilityLabel === c.search)!;
const shows = (message: string) => header.some((p) => p.children === message);

it('ignores a late result while the next query is still debouncing, even if cleared again', async () => {
  let finish!: (value: unknown) => void;
  const customers = vi
    .fn(() => Promise.resolve<unknown>([]))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  await mount({ customers });
  await act(async () => input().onChangeText!('Ada'));
  await act(async () => finish([{ id: '1', name: 'Bob' }]));
  expect(rows).toBeUndefined();
  await act(async () => input().onChangeText!(''));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
  expect(customers).toHaveBeenCalledTimes(2);
  expect(shows(c.emptyHint)).toBe(true);
});

it('distinguishes empty searches from an empty salon and submits a spaced phone once', async () => {
  const customers = vi.fn(async (_org: string, _term: string) => []);
  await mount({ customers });
  expect(shows(c.emptyHint)).toBe(true);
  await act(async () => input().onChangeText!('  +48 600\u00a0100\u202f200 '));
  const submit = input().onSubmitEditing!;
  await act(async () => {
    submit();
    submit();
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
  expect(customers.mock.calls.map((call) => call[1])).toEqual(['', '+48600100200']);
  expect(shows(c.searchHint)).toBe(true);
  expect(shows(c.emptyHint)).toBe(false);
});

it('cancels the outstanding search on exit', async () => {
  let finish!: (value: unknown) => void;
  const customers = vi.fn(
    (..._args: unknown[]) =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await mount({ customers });
  const signal = customers.mock.calls[0]!.at(-1) as AbortSignal;
  await act(async () => root.render(null));
  expect(signal.aborted).toBe(true);
  await act(async () => finish([]));
});

it('reports a malformed page instead of claiming there are no clients', async () => {
  await mount({ customers: async () => [null] });
  expect(shows(t.error.network)).toBe(true);
  expect(shows(c.emptyHint)).toBe(false);
});

it('normalizes pasted spacing on create and ignores spacing-only changes on edit', () => {
  const form = { name: 'Ada', phone: ' 600\u00a0100\u202f200 ', email: '', locale: 'pl' as const };
  const client = { ...form, phone: '+48600100200' };
  expect(newCustomerBody(form, '48')).toMatchObject({ ok: true, body: { phone: client.phone } });
  expect(contactsChange(client as CustomerDetail, form, '48')).toEqual({ ok: true, change: null });
  expect(newCustomerBody({ ...form, phone: ' \u00a0 ' }, '48')).toEqual({
    ok: false,
    problem: 'phone',
  });
});

it('labels contact fields and keeps spacing while typing at 320px and 200% text', async () => {
  const form = { name: 'Ada', phone: '', email: '', locale: 'pl' as const };
  const onChange = vi.fn();
  await act(async () =>
    root.render(
      createElement(ClientContactsFields, {
        t,
        form,
        onChange,
        timeZone: 'Europe/Warsaw',
        problem: 'phone',
      }),
    ),
  );
  const k = t.clientCard;
  expect(fields.map((field) => field.accessibilityLabel)).toEqual([k.name, k.phone, k.email]);
  const phone = fields[1]!;
  expect(phone).toMatchObject({ keyboardType: 'phone-pad', error: k.badPhone });
  phone.onChangeText!('600 100 200');
  expect(onChange).toHaveBeenCalledWith({ ...form, phone: '600 100 200' });
});
