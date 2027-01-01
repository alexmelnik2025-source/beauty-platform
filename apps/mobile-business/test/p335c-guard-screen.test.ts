import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type GuardedClients } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { GuardScreen } from '../src/screens/GuardScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  'aria-invalid'?: boolean;
  onChangeText?: (text: string) => void;
  onPress?: () => void;
  numberOfLines?: number;
  style?: { flexWrap?: string; flexDirection?: string };
  value?: string;
};
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  View: control,
  Text: control,
  Pressable: control,
  TextInput: control,
  ActivityIndicator: () => null,
  FlatList: ({
    data,
    renderItem,
    ListHeaderComponent,
    ListEmptyComponent,
  }: {
    data: GuardedClients['items'];
    renderItem: (row: { item: GuardedClients['items'][number] }) => ReactNode;
    ListHeaderComponent: ReactNode;
    ListEmptyComponent: ReactNode;
  }) =>
    createElement(
      React.Fragment,
      null,
      ListHeaderComponent,
      data.length
        ? data.map((item) =>
            createElement(React.Fragment, { key: item.customerId }, renderItem({ item })),
          )
        : ListEmptyComponent,
    ),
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

const t = DICTIONARIES.ru;
const g = t.guard;
const settings = {
  enabled: true,
  maxChanges: 3,
  windowHours: 48,
  lateCancelMinutes: null,
  maxNoShows: null,
  action: 'approval' as const,
  version: 1,
};
const client = {
  customerId: 'customer-one',
  name: 'Test Client',
  phone: '5550101',
  email: 'test@example.invalid',
  reasons: ['changes' as const],
  changes: 3,
  lateCancellations: 0,
  noShows: 0,
  noShowAmountGrosze: 0,
  releasedAt: null,
  rule: 'salon' as const,
};
const list = { enabled: true, action: settings.action, currency: 'PLN', items: [client] };
const releaseLabel = fill(g.releaseOne, { name: client.name });
function setup() {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'guardSettings').mockResolvedValue(settings);
  const clients = vi.spyOn(api, 'guardedClients').mockResolvedValue(list);
  const save = vi.spyOn(api, 'saveGuardSettings').mockResolvedValue({ ...settings, maxChanges: 4 });
  const release = vi.spyOn(api, 'releaseGuard').mockResolvedValue(null as never);
  const mount = (locationId = 'loc') =>
    act(async () =>
      root.render(
        createElement(GuardScreen, {
          api,
          t,
          locale: 'ru',
          onBack: vi.fn(),
          salon: {
            orgId: 'org',
            orgName: 'Studio',
            locationId,
            locationName: 'Studio',
            role: 'owner',
            city: 'Warsaw',
            currency: 'PLN',
          },
        }),
      ),
    );
  return { mount, read, clients, save, release };
}
const find = (label: string) => [...controls].find((c) => c.accessibilityLabel === label);
const visible = () =>
  [...controls]
    .flatMap((c) => [c.children, c.accessibilityLabel, c.value])
    .filter((v) => typeof v === 'string')
    .join(' ');
const press = (label: string) =>
  act(async () => {
    find(label)!.onPress!();
  });

it('labels invalid thresholds at 320px and 200% text, then retries once after rate limiting', async () => {
  const { mount, save } = setup();
  save.mockRejectedValueOnce(new ApiError(429, client.email));
  await mount();
  await press(g.rulesChange);
  for (const value of ['', '0', '1.5', '51', 'abc']) {
    act(() => find(g.changes)!.onChangeText!(value));
    await press(g.rulesSave);
    expect(find(g.changes)).toMatchObject({
      'aria-invalid': true,
      accessibilityHint: g.problem.changes,
    });
    expect(save).not.toHaveBeenCalled();
  }
  const label = [...controls].find((c) => c.children === g.changes);
  expect(label).toBeDefined();
  expect(label?.numberOfLines).toBeUndefined();
  const pair = [...controls].find((c) =>
    React.Children.toArray(c.children).some(
      (child) =>
        React.isValidElement<{ label?: string }>(child) && child.props.label === g.windowDays,
    ),
  );
  expect(pair?.style).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
  act(() => find(g.changes)!.onChangeText!('4'));
  const submit = find(g.rulesSave)!.onPress!;
  await act(async () => {
    submit();
    submit();
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(visible()).toContain(t.error.tooMany);
  expect(visible()).not.toContain(client.email);
  await press(g.rulesSave);
  expect(save).toHaveBeenCalledTimes(2);
  expect(visible()).toContain(g.rulesSaved);
});

it('hides the previous salon immediately and ignores its late read', async () => {
  const { mount, clients, read } = setup();
  await mount();
  expect(visible()).toContain(client.name);
  expect(visible()).not.toContain(client.phone);
  let finish!: (value: GuardedClients) => void;
  clients
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValue({ ...list, items: [] });
  await mount('second');
  expect(visible()).not.toContain(client.name);
  expect(find(releaseLabel)).toBeUndefined();
  await mount('third');
  await act(async () => finish(list));
  expect(visible()).toContain(g.none);
  expect(visible()).not.toContain(client.name);
  expect(read).toHaveBeenCalledTimes(3);
});

it('rejects missing counts before showing client details and retries only the list', async () => {
  const { mount, clients, read } = setup();
  clients.mockResolvedValueOnce({ ...list, items: [{ ...client, changes: undefined as never }] });
  await mount();
  expect(visible()).not.toContain(client.name);
  await press(t.day.refresh);
  expect(find(releaseLabel)).toBeDefined();
  expect(read).toHaveBeenCalledTimes(1);
});

it.each([
  null,
  {},
  { customerId: client.customerId, releasedAt: 'invalid' },
  { customerId: 'other', releasedAt: '2026-12-30T00:00:00Z' },
])('checks an uncertain release (%j) before repeating it', async (response) => {
  const { mount, clients, release } = setup();
  release.mockResolvedValueOnce(response as never);
  await mount();
  await press(releaseLabel);
  act(() => find(fill(g.note, { currency: 'zł' }))!.onChangeText!('private note'));
  await press(g.releaseYes);
  expect(visible()).not.toContain(g.released);
  expect(find(fill(g.note, { currency: 'zł' }))?.value).toBe('private note');
  clients.mockResolvedValue({ ...list, items: [] });
  await press(g.releaseYes);
  expect(release).toHaveBeenCalledTimes(1);
  expect(visible()).toContain(g.released);
  expect(visible()).not.toContain('private note');
});

it('clears private details on denied access and ignores a late settings response', async () => {
  const { mount, read, clients } = setup();
  let finish!: (value: typeof settings) => void;
  read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  clients.mockRejectedValueOnce(new ApiError(403, client.email));
  await mount();
  await act(async () => finish(settings));
  expect(visible()).toContain(t.rights.deny);
  expect(visible()).not.toContain(client.email);
  expect(find(g.rulesChange)).toBeUndefined();
  await press(t.day.refresh);
  expect(find(g.rulesChange)).toBeDefined();
});

it('confirms a partial response from the fresh list without a second write', async () => {
  const { mount, clients, release } = setup();
  await mount();
  await press(releaseLabel);
  clients.mockResolvedValueOnce(list).mockResolvedValue({ ...list, items: [] });
  const submit = find(g.releaseYes)!.onPress!;
  await act(async () => {
    submit();
    submit();
  });
  expect(release).toHaveBeenCalledTimes(1);
  expect(clients).toHaveBeenCalledTimes(4);
  expect(visible()).toContain(g.released);
  expect(visible()).not.toContain(client.name);
});
