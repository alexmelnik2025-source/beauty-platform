import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { StaffProfileSection } from '../src/screens/StaffProfileSection';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  onPress?: () => void | Promise<void>;
  onChangeText?: (text: string) => void;
  value?: string;
};
const controls = new Set<Control>();
function mockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: mockControl,
  Text: mockControl,
  Image: mockControl,
  Switch: mockControl,
}));
jest.mock('../src/ui', () => ({
  ...jest.requireActual<object>('../src/ui'),
  Button: mockControl,
  Pressable: mockControl,
  Card: mockControl,
  ErrorText: mockControl,
}));
jest.mock('../src/formFields', () => ({ FormField: mockControl }));
jest.mock('../src/screens/BookingLinkScreen', () => ({ ActionError: mockControl }));
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: async () => ({
    canceled: false,
    assets: [{ uri: 'data:image/png;base64,AA==' }],
  }),
}));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function control(label: string) {
  const matches = [...controls].filter((p) => p.label === label || p.accessibilityLabel === label);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
const t = DICTIONARIES.pl;
const p = t.staffProfile;
async function press(label: string) {
  await act(async () => {
    await control(label).onPress!();
  });
}
async function mount(serviceIds: string[]) {
  let person = {
    id: 'a',
    displayName: 'Anna',
    bio: null,
    customSpecialty: null,
    specialties: [],
    active: true,
    serviceIds,
    photoUrl: '/old',
  };
  const api = {
    absoluteUrl: (url: string) => url,
    staff: async () => [{ ...person }],
    portfolio: async () => [],
    services: async () =>
      ['Cut', 'Color', 'Old'].map((name) => ({
        name,
        id: name,
        active: name !== 'Old',
        staffIds: person.serviceIds.includes(name) ? ['a'] : [],
      })),
    setStaffServices: async (_org: string, _loc: string, _id: string, ids: string[]) =>
      (person = { ...person, serviceIds: ids }),
    setStaffPhoto: async () => {
      person = { ...person, photoUrl: '/new' };
    },
  };
  await act(async () =>
    root.render(
      createElement(StaffProfileSection, {
        api: api as unknown as BusinessApi,
        t,
        staffId: 'a',
        salon: { orgId: 'o', locationId: 'l', role: 'owner' } as SalonChoice,
        onRenamed: () => {},
      }),
    ),
  );
  return () => person;
}
it('counts only assigned services that are offered', async () => {
  await mount(['Cut', 'Color', 'Old']);
  expect([...controls].map((c) => c.children).filter((x) => typeof x === 'string')).toContain(
    fill(p.servicesCount, { count: '2', all: '2' }),
  );
});
it('updates the open portfolio after reassignment without losing the caption', async () => {
  const person = await mount(['Cut']);
  await press(t.salonProfile.portfolio);
  act(() => control(t.salonProfile.caption).onChangeText!('Bob'));
  await press(p.edit);
  await act(async () => {
    await [...controls].find((c) => c.accessibilityLabel === 'Cut')!.onPress!();
  });
  await press('Color');
  await press(p.save);
  expect(person().serviceIds).toEqual(['Color']);
  expect(control(t.salonProfile.caption).value).toBe('Bob');
  expect(
    [...controls].filter((c) => ['Cut', 'Color'].includes(c.label ?? '')).map((c) => c.label),
  ).toEqual(['Color']);
});
it('dismisses the old removal prompt when replacing the photo', async () => {
  const person = await mount(['Cut']);
  await press(p.photoRemove);
  expect(control(p.photoYes)).toBeDefined();
  await press(p.photoChange);
  expect(person().photoUrl).toBe('/new');
  expect([...controls].some((c) => c.label === p.photoYes)).toBe(false);
});

it('keeps a service added on another phone when saving only service edits', async () => {
  const person = await mount([]);
  await press(p.edit);
  await press('Color');
  person().serviceIds = ['Cut'];
  await press(p.save);
  expect(person().serviceIds).toEqual(['Cut', 'Color']);
});

it('stops for review when another phone disabled the specialist during service edits', async () => {
  const person = await mount([]);
  await press(p.edit);
  await press('Color');
  person().active = false;
  await press(p.save);
  expect(person().serviceIds).toEqual([]);
  expect([...controls].some((c) => c.children === p.changedMeanwhile)).toBe(true);
});

it('warns in the editor until at least one active service is selected', async () => {
  await mount(['Old']);
  const warns = () => [...controls].some((c) => c.children === p.noServices);
  expect(warns()).toBe(true);
  await press(p.edit);
  expect(warns()).toBe(true);
  await press('Cut');
  expect(warns()).toBe(false);
  await press('Cut');
  expect(warns()).toBe(true);
});
