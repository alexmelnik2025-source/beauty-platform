import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, type ReactNode } from 'react';
import type { BusinessApi, CustomerList } from '../src/api';
import type { ContactsForm } from '../src/clientContacts';
import { DICTIONARIES } from '../src/i18n';
import { ClientsScreen } from '../src/screens/ClientsScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  onPress?: () => void;
  onChange?: (form: ContactsForm) => void;
  form?: ContactsForm;
  onSubmitEditing?: () => void;
};
let controls: Control[];
let rows: CustomerList | undefined;
function collect(node: ReactNode) {
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement<Control>(child)) return;
    controls.push(child.props);
    collect(child.props.children);
  });
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  FlatList: (props: {
    data?: CustomerList;
    ListHeaderComponent: ReactNode;
    ListFooterComponent: ReactNode;
  }) => {
    rows = props.data;
    controls = [];
    collect(props.ListHeaderComponent);
    collect(props.ListFooterComponent);
    return null;
  },
}));
vi.mock('../src/screens/ClientFiltersSheet', () => ({
  FilterChip: () => null,
  ClientFiltersSheet: ({ children }: Control) => {
    collect(children);
    return null;
  },
}));
vi.mock('../src/screens/ClientContactsFields', () => ({
  ClientContactsFields: () => null,
  useClientLayout: () => ({ stacked: false }),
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
async function press(label: string, times = 1) {
  const button = controls.find((c) => (c.label ?? c.accessibilityLabel) === label);
  expect(button?.onPress, label).toBeDefined();
  await act(async () => {
    for (let i = 0; i < times; i++) button!.onPress!();
  });
}

it('keeps the draft and reconciles a missing creation id before posting again', async () => {
  const form: ContactsForm = { name: 'Anna', phone: '+48600100200', email: '', locale: 'en' };
  const createCustomer = vi.fn().mockResolvedValue({});
  const customers = vi.fn().mockResolvedValue([]);
  await mount({ createCustomer, customers });
  await press(t.clientCard.add);
  await act(async () => controls.find((c) => c.form)!.onChange!(form));
  await press(t.clientCard.create);
  expect(createCustomer).toHaveBeenCalledTimes(1);
  expect(controls.find((c) => c.form)?.form).toEqual(form);
  expect(controls.some((c) => c.children === t.error.network)).toBe(true);
  await press(t.clientCard.create);
  expect(customers).toHaveBeenLastCalledWith('org', form.phone);
  expect(createCustomer.mock.calls[1]?.[2]).toBe(createCustomer.mock.calls[0]?.[2]);
});

it('keeps the page and offset when the next page has no usable client id', async () => {
  const first = Array.from({ length: 50 }, (_, i) => ({ id: String(i), name: 'Anna' }));
  const customers = vi
    .fn()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce([{ name: 'Bob' }])
    .mockResolvedValueOnce([{ id: 'b', name: 'Bob' }]);
  await mount({ customers });
  await press(t.clients.more);
  expect(rows).toEqual(first);
  expect(controls.some((c) => c.children === t.error.network)).toBe(true);
  await press(t.clients.more);
  expect(customers.mock.calls[2]?.[11]).toBe(50);
  expect(rows?.length).toBe(51);
});

it('opens filters even when the tag response is incomplete', async () => {
  await mount({ customerTags: async () => ({}) });
  await press(t.clients.filters + ' (0)');
  expect(controls.some((c) => c.label === t.clients.clearFilters)).toBe(true);
});

it('starts only one CSV export for a double tap and allows retry after failure', async () => {
  const clientsCsv = vi.fn().mockRejectedValue(new Error());
  await mount({ clientsCsv });
  await press(t.clients.filters + ' (0)');
  await press(t.clients.csv, 2);
  expect(clientsCsv).toHaveBeenCalledTimes(1);
  await press(t.clients.csv);
  expect(clientsCsv).toHaveBeenCalledTimes(2);
});
