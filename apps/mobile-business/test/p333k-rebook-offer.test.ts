import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { RebookOfferSection } from '../src/screens/RebookOfferSection';

type Control = {
  accessibilityRole?: string;
  accessibilityState?: object;
  role?: string;
  accessibilityLiveRegion?: string;
  numberOfLines?: number;
  children?: ReactNode;
  accessibilityLabel?: string;
  onPress?: () => Promise<void>;
};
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
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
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

it('does not request the old visit status after leaving during a send', async () => {
  const read = vi.fn().mockResolvedValue(available);
  let resolve!: (value: unknown) => void;
  const response = new Promise((done) => {
    resolve = done;
  });
  await mount(read, vi.fn().mockReturnValue(response));
  let pending!: Promise<void>;
  act(() => {
    pending = button(words.send)!();
  });
  act(() => root.render(null));
  await act(async () => {
    resolve({});
    await pending;
  });
  expect(read).toHaveBeenCalledTimes(1);
});

it.each([null, {}, { enabled: true, sentAt: null }])(
  'retries only the status for %j and allows one send after recovery',
  async (partial) => {
    const read = vi.fn().mockResolvedValueOnce(partial).mockResolvedValue(available);
    const post = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(sent);
    await mount(read, post);
    expect(button(words.send)).toBeUndefined();
    expect([...controls].find((c) => c.accessibilityLabel === retry)?.accessibilityRole).toBe(
      'button',
    );
    await act(async () => button(retry)!());
    expect(post).not.toHaveBeenCalled();
    const send = button(words.send)!;
    await act(async () => {
      await Promise.all([send(), send()]);
    });
    expect(post).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(3);
    expect([...controls].some((c) => c.children === t.error.network)).toBe(true);
    await act(async () => button(words.send)!());
    expect(post).toHaveBeenCalledTimes(2);
    expect(confirmed()).toBe(true);
    expect([...controls].find((c) => c.children === words.sent)).toMatchObject({
      role: 'status',
      accessibilityLiveRegion: 'polite',
    });
    expect(button(words.send)).toBeUndefined();
  },
);

it('keeps the send label and hint multiline and announces a pending send on narrow screens', async () => {
  await mount(vi.fn().mockResolvedValue(available), vi.fn().mockReturnValue(new Promise(() => {})));
  for (const label of [words.send, words.hint]) {
    const text = [...controls].find((c) => c.children === label);
    expect(text).toBeDefined();
    expect(text?.numberOfLines).toBeUndefined();
  }
  act(() => {
    void button(words.send)!();
  });
  expect([...controls].find((c) => c.accessibilityLabel === words.send)).toMatchObject({
    accessibilityRole: 'button',
    accessibilityState: { busy: true, disabled: true },
  });
});

it('requires a fresh status if a replacement API returns incomplete data', async () => {
  await mount(vi.fn().mockResolvedValue(available));
  expect(button(words.send)).toBeDefined();
  const read = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(sent);
  await mount(read);
  expect(button(words.send)).toBeUndefined();
  await act(async () => button(retry)!());
  expect(confirmed()).toBe(true);
});
