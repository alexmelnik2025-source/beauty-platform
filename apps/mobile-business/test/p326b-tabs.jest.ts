import { expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { BusinessTabPager, type MainTab } from '../src/BusinessTabPager';
import { useTabPage } from '../src/tabPage';

jest.mock('react-native', () => ({ View: ({ children }: { children: ReactNode }) => children }));
jest.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => false }));
const mockPager = jest.fn(({ children }: { children: ReactNode; enabled: boolean }) => children);
jest.mock('../src/PagerSurface', () => ({
  PagerSurface: (props: Parameters<typeof mockPager>[0]) => mockPager(props),
}));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');

it('falls back from an unknown tab and locks swiping only while the nested page is active', () => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
  const onSelect = jest.fn();
  function Clients() {
    useTabPage(true);
    return null;
  }
  function open(selected: MainTab) {
    act(() =>
      root.render(
        h(BusinessTabPager, {
          selected,
          onSelect,
          enabled: true,
          tabs: [
            { id: 'calendar', label: 'Calendar' },
            { id: 'clients', label: 'Clients' },
          ],
          children: { calendar: null, clients: h(Clients), shop: null, more: null },
        }),
      ),
    );
    return mockPager.mock.calls.at(-1)?.[0].enabled;
  }
  try {
    expect(open('unknown' as MainTab)).toBe(true);
    expect(onSelect.mock.calls).toEqual([['calendar']]);
    expect(open('clients')).toBe(false);
    expect(open('calendar')).toBe(true);
    expect(open('clients')).toBe(false);
    expect(open('calendar')).toBe(true);
  } finally {
    act(() => root.unmount());
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  }
});
