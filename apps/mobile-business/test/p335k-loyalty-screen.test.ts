import React, { act, createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BusinessApi, LoyaltyProgram } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { LoyaltyScreen } from '../src/screens/LoyaltyScreen';
import { loyaltySections, useLoyaltyLoad } from '../src/screens/useLoyaltyLoad';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
}));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const t = DICTIONARIES.ru;
const program = { enabled: false, version: 0, earnRules: [] } as unknown as LoyaltyProgram;
function setup(method: string, request: ReturnType<typeof vi.fn>) {
  const api = { [method]: request } as unknown as BusinessApi;
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    orgName: 'Org',
    locationName: 'Salon',
    city: '',
    currency: 'PLN',
    role: 'owner' as const,
  };
  const screen = () =>
    render(
      createElement(LoyaltyScreen, {
        api,
        salon,
        t,
        locale: 'ru',
        timeZone: 'Europe/Warsaw',
        onBack: vi.fn(),
      }),
    );
  return { sections: loyaltySections(api, salon), screen };
}

it.each([
  ['history', 'loyaltyTransactions', [null], []],
  ['history', 'loyaltyTransactions', [{}], []],
  ['history', 'loyaltyTransactions', [{ id: 'one', type: 'earn', note: {} }], []],
  ['services', 'services', [{ id: 'one', active: true }], []],
  ['products', 'products', { products: [null] }, { products: [] }],
] as const)(
  'rejects broken %s rows without caching them and accepts an empty retry',
  async (key, method, broken, empty) => {
    const request = vi.fn().mockResolvedValueOnce(broken).mockResolvedValue(empty);
    const load = setup(method, request).sections[key];
    await expect(load.read(new AbortController().signal)).rejects.toThrow();
    expect(load.fresh()).toBeNull();
    expect(await load.read(new AbortController().signal)).toEqual([]);
    expect(request).toHaveBeenCalledTimes(2);
  },
);

it.each([{ spendServiceIds: {} }, { spendProductIds: [null] }, { spendServices: 'false' }])(
  'offers a labelled retry for invalid spending settings %j at 320px and 200%%',
  async (patch) => {
    const { sections, screen } = setup('loyaltyProgram', vi.fn());
    await sections.program.save(Promise.resolve({ ...program, ...patch } as LoyaltyProgram));
    const html = screen();
    expect(html).toContain('aria-label="' + t.day.refresh + ' · ' + t.loyalty.title + '"');
    expect(html).not.toContain('role="switch"');
  },
);

afterEach(() => vi.unstubAllGlobals());

it('retries once on double press and ignores a late result after leaving and returning', async () => {
  const { createRoot } = await vi.importActual<{
    createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
  }>('react-dom/client');
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  let finish!: (data: LoyaltyProgram) => void;
  const request = vi
    .fn()
    .mockRejectedValueOnce(new Error())
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValue(program);
  const load = setup('loyaltyProgram', request).sections.program;
  let state!: ReturnType<typeof useLoyaltyLoad<LoyaltyProgram>>;
  function Screen() {
    state = useLoyaltyLoad(load, t, t.loyalty.title);
    return null;
  }
  try {
    await act(async () => root.render(createElement(Screen)));
    expect(render(state.notice)).toContain(t.day.refresh + ' · ' + t.loyalty.title);
    await act(async () => {
      state.refresh();
      state.refresh();
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(state.blocked).toBe(true);
    act(() => root.render(null));
    expect(request.mock.calls[1]![1].aborted).toBe(true);
    await act(async () => root.render(createElement(Screen)));
    await act(async () => finish({ ...program, version: 9 }));
    expect(state.data).toBe(program);
    expect(state.blocked).toBe(false);
    expect(load.fresh()).toBe(program);
  } finally {
    act(() => root.unmount());
  }
});

it('does not let malformed spending limits supersede a valid retry', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce({ ...program, version: 9, spendProductIds: {} })
    .mockResolvedValue(program);
  const { sections, screen } = setup('loyaltyProgram', request);
  await expect(sections.program.read(new AbortController().signal)).rejects.toThrow();
  expect(sections.program.fresh()).toBeNull();
  await sections.program.read(new AbortController().signal);
  await sections.history.save(Promise.resolve([]));
  const html = screen();
  expect(html).toContain('role="switch"');
  expect(html).toContain('aria-label="' + t.loyalty.off + '"');
  expect(html).toContain(t.loyalty.noHistory);
});
