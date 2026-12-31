import React, { act, createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi, type SalonWaitlist } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { MenuDetail } from '../src/screens/MenuDetail';
import { TabPageContext } from '../src/tabPage';
import { Button } from '../src/ui';

const text = vi.fn();
vi.mock('react-native', async () => {
  const container = ({ children }: { children: ReactNode }) => children;
  return {
    ...(await vi.importActual<object>('react-native-web')),
    ScrollView: container,
    View: container,
    Text: ({ children }: { children: ReactNode }) => {
      text(children);
      return React.Children.toArray(children).filter(React.isValidElement);
    },
    BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
    useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  };
});
vi.mock('../src/ui', async (original) => ({
  ...(await original<typeof import('../src/ui')>()),
  Button: vi.fn(() => null),
  Heading: () => null,
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('retries an incomplete standalone waitlist once and ignores a late failure after leaving More', async () => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const date = '2099-12-31';
  const t = DICTIONARIES.pl;
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    role: 'owner' as const,
    currency: 'PLN',
    city: 'Łódź',
    orgName: 'Studio',
    locationName: 'Studio',
  };
  let fail!: () => void;
  const read = vi
    .spyOn(api, 'waitlist')
    .mockResolvedValueOnce({ from: date } as SalonWaitlist)
    .mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = () => reject(new Error('offline'));
      }),
    )
    .mockResolvedValueOnce({ from: date, items: [] });
  const show = (active: boolean) =>
    act(async () => {
      root.render(
        createElement(
          TabPageContext.Provider,
          { value: { active, setNested: vi.fn() } },
          createElement(MenuDetail, {
            api,
            salon,
            t,
            locale: 'pl',
            page: 'waitlist',
            date,
            today: date,
            timeZone: 'Europe/Warsaw',
            mayFindClients: true,
            reload: 0,
            onBack: vi.fn(),
            onBook: vi.fn(),
          }),
        ),
      );
    });
  try {
    await show(true);
    const buttons = vi.mocked(Button);
    const retry = buttons.mock.calls.find(([p]) => p.label === t.day.refresh)![0];
    expect(retry.a11yLabel).toBe(`${t.day.refresh}: ${t.waitlist.title}`);
    await act(async () => {
      retry.onPress();
      retry.onPress();
    });
    expect(read).toHaveBeenCalledTimes(2);
    await show(false);
    expect(read.mock.calls[1]?.[3]?.aborted).toBe(true);
    buttons.mockClear();
    await show(true);
    expect(read).toHaveBeenCalledTimes(3);
    expect(text).toHaveBeenCalledWith(' (0)');
    await act(async () => fail());
    expect(buttons.mock.calls.map(([p]) => p.label)).toEqual([t.shop.back]);
  } finally {
    act(() => root.unmount());
  }
});
