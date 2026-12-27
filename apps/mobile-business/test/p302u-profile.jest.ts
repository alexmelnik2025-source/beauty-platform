import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, type BusinessApi, type ServiceList } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { Portfolio, ServiceImage } from '../src/screens/ProfilePhotos';
import { ProfileScreen } from '../src/screens/ProfileScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  role?: string;
  'aria-invalid'?: boolean;
  onPress?: () => Promise<void>;
};
const mounted = new Set<Control>();
function useMounted(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
}
function MockView(props: Control) {
  useMounted(props);
  return props.children;
}
function MockText(props: Control) {
  useMounted(props);
  return null;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'ios', select: (options: { ios: unknown }) => options.ios },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  View: MockView,
  Pressable: MockView,
  Text: MockText,
  Image: MockText,
  TextInput: MockText,
  ScrollView: MockView,
  ActivityIndicator: () => null,
}));
jest.mock('../src/FormScrollView', () => ({
  ...jest.requireActual<object>('../src/FormScrollView'),
  FormScrollView: MockView,
}));
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: async () => {
    throw new Error();
  },
}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: MockView }));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      innerWidth: 320,
      innerHeight: 640,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function control(label: string) {
  const matches = [...mounted].filter((p) => p.accessibilityLabel === label);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
function press(label: string) {
  return act(async () => {
    await control(label).onPress!();
  });
}

const { en, uk } = DICTIONARIES;
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'staff' as const,
  orgName: 'Studio',
  locationName: 'Studio',
  city: 'Warsaw',
  currency: 'PLN',
};
const work = { id: 'a', caption: 'Fale', serviceName: 'Cut', url: '/a' };
function gallery(works: (typeof work)[], editable = false) {
  const removeWork = jest.fn(async () => {});
  const api = {
    portfolio: async () => (removeWork.mock.calls.length ? [] : works),
    services: async () => [],
    absoluteUrl: (url: string) => url,
    removeWork,
  } as unknown as BusinessApi;
  return {
    removeWork,
    render: (t = en) =>
      act(async () =>
        root.render(createElement(Portfolio, { api, t, salon, staffId: 'me', editable })),
      ),
  };
}
function texts() {
  return [...mounted].map((p) => (Array.isArray(p.children) ? p.children.join('') : p.children));
}
it('reports zero photos after loading a read-only empty portfolio', async () => {
  await gallery([]).render();
  await press(en.salonProfile.portfolio);
  expect(texts()).toContain('0 / 20');
});
it('distinguishes identical works and their delete controls by position', async () => {
  await gallery([work, { ...work, id: 'b' }], true).render();
  await press(en.salonProfile.portfolio);
  const labels = [...mounted]
    .filter((p) => p.onPress && p.accessibilityLabel?.includes('Fale'))
    .map((p) => p.accessibilityLabel);
  expect(labels).toHaveLength(4);
  expect(new Set(labels).size).toBe(4);
});
it('deletes only once and translates the confirmation when switching language', async () => {
  const { render, removeWork } = gallery([work], true);
  await render();
  await press(en.salonProfile.portfolio);
  await press(en.staffProfile.photoRemove + ' · Fale');
  const confirm = control(en.salon.photoRemoveYes).onPress!;
  await act(async () => {
    await Promise.all([confirm(), confirm()]);
  });
  expect(removeWork).toHaveBeenCalledTimes(1);
  expect(texts()).toContain(en.salon.photoRemoved);
  await render(uk);
  expect(texts()).toContain(uk.salon.photoRemoved);
});
it.each(['picker', 'delete'])(
  'translates an outstanding service photo %s error',
  async (action) => {
    const api = {
      absoluteUrl: () => '/a',
      saveServiceImage: async () => {
        throw new ApiError(400, 'bad');
      },
    } as unknown as BusinessApi;
    const service = { id: 'cut', name: 'Cut', photoUrl: '/a' } as ServiceList[number];
    const render = (t = en) =>
      act(async () =>
        root.render(createElement(ServiceImage, { api, t, salon, service, onChange: jest.fn() })),
      );
    await render();
    await press(action === 'picker' ? en.staffProfile.photoChange : en.staffProfile.photoRemove);
    const alert = () => [...mounted].find((p) => p.role === 'alert')?.children;
    const key = action === 'picker' ? 'network' : 'generic';
    expect(alert()).toBe(en.error[key]);
    await render(uk);
    expect(alert()).toBe(uk.error[key]);
  },
);
it('shows rejected language edits at their field even after collapsing before save', async () => {
  const setStaffLanguages = jest.fn(async () => {
    throw new ApiError(400, 'bad');
  });
  const api = {
    staff: async () => [{ id: 'me', languages: [], displayName: 'Eva' }],
    setStaffLanguages,
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(ProfileScreen, {
        api,
        t: en,
        salon,
        staffId: 'me',
        locale: 'en',
        onBack: jest.fn(),
      }),
    ),
  );
  await press(en.newVisit.change);
  await press('English');
  await press(en.newVisit.change);
  await press(en.profile.save);
  expect(setStaffLanguages).toHaveBeenCalledTimes(1);
  expect([...mounted].find((p) => p.role === 'group')?.['aria-invalid']).toBe(true);
});
