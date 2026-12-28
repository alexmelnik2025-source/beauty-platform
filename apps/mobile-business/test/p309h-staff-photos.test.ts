import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { StaffProfileSection } from '../src/screens/StaffProfileSection';
import { Portfolio } from '../src/screens/ProfilePhotos';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = { children?: ReactNode; accessibilityLabel?: string; onPress?: () => unknown };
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
vi.mock('expo-image-picker', () => ({}));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Platform: { OS: 'ios', select: (options: { ios: unknown }) => options.ios },
  Pressable: control,
  View: control,
  Text: () => null,
  Image: () => null,
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Card: control,
  ErrorText: control,
}));
vi.mock('../src/formFields', () => ({ FormField: control }));
vi.mock('../src/screens/BookingLinkScreen', () => ({ ActionError: control }));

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
const props = {
  t,
  salon: { orgId: 'org', locationId: 'loc', role: 'owner' } as SalonChoice,
  staffId: 'a',
};
function button(label: string) {
  const match = [...controls].find((c) => c.accessibilityLabel === label);
  expect(match, label).toBeDefined();
  return match!.onPress!;
}
async function press(label: string) {
  await act(async () => {
    await button(label)();
  });
}

it('offers a retry instead of computing initials from a missing name', async () => {
  const person = { id: 'a', specialties: [], serviceIds: [], active: true };
  const api = {
    staff: vi
      .fn()
      .mockResolvedValueOnce([person])
      .mockResolvedValue([{ ...person, displayName: 'Anna' }]),
    services: async () => [],
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(createElement(StaffProfileSection, { ...props, api, onRenamed: vi.fn() })),
  );
  await press(t.retry + ': ' + t.staffProfile.title);
  button(t.staffProfile.edit);
});

const work = { id: '1', caption: 'Waves', serviceName: 'Cut', url: '/photo' };
async function gallery(portfolio: () => Promise<unknown>) {
  const removeWork = vi.fn(async () => {});
  const api = {
    portfolio,
    removeWork,
    services: async () => [],
    absoluteUrl: (url: string) => url,
  } as unknown as BusinessApi;
  await act(async () => root.render(createElement(Portfolio, { ...props, api, editable: true })));
  await press(t.salonProfile.portfolio);
  return removeWork;
}

it('retries an incomplete portfolio instead of displaying a broken thumbnail', async () => {
  await gallery(
    vi
      .fn()
      .mockResolvedValueOnce([{ ...work, url: undefined }])
      .mockResolvedValue([work]),
  );
  await press(t.retry);
  button(t.staffProfile.photoRemove + ' · ' + work.caption);
});

it('sends one delete when confirmation is tapped twice before render', async () => {
  const remove = await gallery(async () => [work]);
  await press(t.staffProfile.photoRemove + ' · ' + work.caption);
  const confirm = button(t.salon.photoRemoveYes);
  await act(async () => {
    await Promise.all([confirm(), confirm()]);
  });
  expect(remove).toHaveBeenCalledTimes(1);
});

it('does not confirm a lost delete from a response missing the work id', async () => {
  const remove = await gallery(
    vi
      .fn()
      .mockResolvedValueOnce([work])
      .mockResolvedValueOnce([{ ...work, id: undefined }])
      .mockResolvedValue([work]),
  );
  remove.mockRejectedValueOnce(new Error());
  await press(t.staffProfile.photoRemove + ' · ' + work.caption);
  await press(t.salon.photoRemoveYes);
  await press(t.retry);
  button(t.salon.photoRemoveYes);
  expect(remove).toHaveBeenCalledTimes(1);
});
