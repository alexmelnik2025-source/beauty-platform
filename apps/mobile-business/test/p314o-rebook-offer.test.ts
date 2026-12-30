import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { RebookOfferSection } from '../src/screens/RebookOfferSection';

type Control = { children?: ReactNode; accessibilityLabel?: string; onPress?: () => Promise<void> };
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Pressable: control,
  View: control,
  Text: control,
  ActivityIndicator: () => null,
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
const words = t.visit.rebookOffer;
const available = { enabled: true, available: true, sentAt: null };
const sent = { ...available, sentAt: '2026-12-28T15:20:00.123Z' };
const retry = t.retry + ' · ' + words.send;
const button = (label: string) =>
  [...controls].find((c) => c.accessibilityLabel === label)?.onPress;
const confirmed = () => [...controls].some((c) => c.children === words.sent);

async function mount(rebookOffer: ReturnType<typeof vi.fn>, sendRebookOffer = vi.fn()) {
  const api = { rebookOffer, sendRebookOffer } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(RebookOfferSection, { api, t, orgId: 'o', locationId: 'l', id: 'v' }),
    ),
  );
}

it.each(['2026', '2026-12-28', '2026-02-31T12:00:00Z'])(
  'retries status instead of confirming sentAt %s',
  async (sentAt) => {
    const read = vi
      .fn()
      .mockResolvedValueOnce({ ...available, sentAt })
      .mockResolvedValue(sent);
    await mount(read);
    expect(confirmed()).toBe(false);
    expect(button(words.send)).toBeUndefined();
    await act(async () => button(retry)!());
    expect(confirmed()).toBe(true);
  },
);

it.each(['truncated', 'offline'])('checks a %s POST response before retrying', async (scenario) => {
  const read = vi
    .fn()
    .mockResolvedValueOnce(available)
    .mockResolvedValueOnce({ ...available, sentAt: '2026' })
    .mockResolvedValue(sent);
  const post =
    scenario === 'offline'
      ? vi.fn().mockRejectedValue(new Error('offline'))
      : vi.fn().mockResolvedValue({ ...available, sentAt: '2026-12-28' });
  await mount(read, post);
  const send = button(words.send)!;
  await act(async () => {
    await Promise.all([send(), send()]);
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(confirmed()).toBe(false);
  expect(button(words.send)).toBeUndefined();
  await act(async () => button(retry)!());
  expect(confirmed()).toBe(true);
  expect(post).toHaveBeenCalledTimes(1);
});
