import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { NoticeDayScreen } from '../src/screens/NoticeDayScreen';

type Control = {
  label?: string;
  children?: ReactNode;
  role?: string;
  accessibilityLiveRegion?: string;
  onPress?: () => void;
};
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function container({ children }: { children: ReactNode }) {
  return children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  ScrollView: container,
  Text: control,
}));
vi.mock('../src/ui', () => ({ colors: {}, Button: control, Heading: control, ErrorText: control }));
vi.mock('../src/screens/HistoryScreen', async (original) => ({
  ...(await original<object>()),
  LoadingSkeleton: control,
}));

it.each([new Error('disconnected'), null])(
  'retries a rejected day read once on double tap and announces an empty day (%s)',
  async (reason) => {
    vi.stubGlobal('window', { HTMLIFrameElement: class {} });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const { createRoot } = await vi.importActual<{
      createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
    }>('react-dom/client');
    const root = createRoot({
      nodeType: 11,
      addEventListener() {},
      ownerDocument: { addEventListener() {} },
    });
    const calendar = vi
      .fn()
      .mockRejectedValueOnce(reason)
      .mockResolvedValueOnce({ location: { timezone: 'Europe/Warsaw' }, appointments: [] });
    const t = DICTIONARIES.pl;
    try {
      await act(async () =>
        root.render(
          createElement(NoticeDayScreen, {
            api: { calendar } as unknown as BusinessApi,
            salon: {
              orgId: 'org',
              locationId: 'loc',
              orgName: 'Org',
              locationName: 'Salon',
              city: '',
              role: 'owner',
              currency: 'PLN',
            },
            locale: 'pl',
            t,
            date: '2026-03-30',
            onBack: vi.fn(),
            onVisit: vi.fn(),
          }),
        ),
      );
      expect([...controls]).toContainEqual(expect.objectContaining({ children: t.error.network }));
      const retry = [...controls].find((item) => item.label === t.retry)!.onPress!;
      await act(async () => {
        retry();
        retry();
      });
      expect(calendar).toHaveBeenCalledTimes(2);
      expect([...controls]).toContainEqual(
        expect.objectContaining({
          children: t.day.empty,
          role: 'status',
          accessibilityLiveRegion: 'polite',
        }),
      );
      expect([...controls].map((item) => item.label).filter(Boolean)).toEqual([
        t.notifications.back,
      ]);
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);
