import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi, ServiceList } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { Portfolio, ServiceImage } from '../src/screens/ProfilePhotos';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  onPress?: () => unknown;
  message?: string;
  source?: { uri: string };
  style?: { width?: number };
};
const controls = new Set<Control>();
function ControlView(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}
const pick = vi.hoisted(() => vi.fn());
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: pick }));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Platform: { OS: 'ios', select: (options: { ios: unknown }) => options.ios },
  Pressable: ControlView,
  View: ControlView,
  Text: () => null,
  Image: ControlView,
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Card: ControlView,
  ErrorText: ControlView,
}));
vi.mock('../src/formFields', () => ({ FormField: ControlView }));
vi.mock('../src/screens/BookingLinkScreen', () => ({ ActionError: ControlView }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  pick.mockReset();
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

const asset = { uri: 'file:///photo.jpg', mimeType: 'image/jpeg' };
const photo = new Blob(['photo'], { type: asset.mimeType });
async function serviceImage() {
  const saveServiceImage = vi.fn().mockResolvedValue(undefined);
  const service = vi.fn().mockResolvedValue({ id: 'cut', photoUrl: '/new' });
  const api = { service, saveServiceImage } as unknown as BusinessApi;
  const onChange = vi.fn();
  await act(async () =>
    root.render(
      createElement(ServiceImage, {
        ...props,
        api,
        service: { id: 'cut', photoUrl: null } as ServiceList[number],
        onChange,
      }),
    ),
  );
  return { saveServiceImage, service, onChange };
}

it('explains denied photo access and allows another selection or cancellation', async () => {
  const { saveServiceImage } = await serviceImage();
  pick.mockRejectedValueOnce({ code: 'ERR_NO_LIBRARY_PERMISSION' });
  await press(t.staffProfile.photoAdd);
  expect([...controls].some((c) => c.message === t.salon.photoNoAccess)).toBe(true);
  pick.mockResolvedValueOnce({ canceled: true, assets: null });
  await press(t.staffProfile.photoAdd);
  expect([...controls].some((c) => c.message)).toBe(false);
  expect(saveServiceImage).not.toHaveBeenCalled();
});

it('does not upload an HTTP error body and retries the selected file', async () => {
  const { saveServiceImage, onChange } = await serviceImage();
  pick.mockResolvedValue({ canceled: false, assets: [asset] });
  const missing = new Response(new Uint8Array([1]), { status: 404 });
  const read = vi.fn().mockResolvedValueOnce(missing).mockResolvedValue(new Response(photo));
  vi.stubGlobal('fetch', read);
  await press(t.staffProfile.photoAdd);
  expect(saveServiceImage).not.toHaveBeenCalled();
  await press(t.retry);
  expect(pick).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(2);
  expect(saveServiceImage).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith('/new');
});

it('checks for a lost upload before retrying without opening the picker', async () => {
  const { saveServiceImage, service, onChange } = await serviceImage();
  pick.mockResolvedValue({ canceled: false, assets: [asset] });
  vi.stubGlobal('fetch', async () => new Response(photo));
  saveServiceImage.mockRejectedValueOnce(new Error());
  service.mockRejectedValueOnce(new Error());
  await press(t.staffProfile.photoAdd);
  await press(t.retry);
  expect(saveServiceImage).toHaveBeenCalledTimes(1);
  expect(pick).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith('/new');
});

it('keeps the thumbnail inside 320 px and clears the last work after a lost reply', async () => {
  const work = { id: '1', caption: 'Waves'.repeat(40), serviceName: 'Cut', url: '/photo' };
  const removeWork = vi.fn().mockRejectedValue(new Error());
  const api = {
    portfolio: vi.fn().mockResolvedValueOnce([work]).mockResolvedValue([]),
    removeWork,
    services: async () => [],
    absoluteUrl: (url: string) => url,
  } as unknown as BusinessApi;
  await act(async () => root.render(createElement(Portfolio, { ...props, api, editable: true })));
  await press(t.salonProfile.portfolio);
  const thumbnail = () => [...controls].find((c) => c.source?.uri === work.url);
  expect(thumbnail()?.style?.width).toBeLessThanOrEqual(320 - 2 * 32);
  button(work.caption + ' · ' + work.serviceName);
  await press(t.staffProfile.photoRemove + ' · ' + work.caption);
  await press(t.salon.photoRemoveYes);
  expect(removeWork).toHaveBeenCalledTimes(1);
  expect(thumbnail()).toBeUndefined();
  button(t.salonProfile.addWork);
});
