import { TeamHoursScreen } from '../src/screens/TeamHoursScreen';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { BusinessApi, type StaffList } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import type { SalonChoice } from '../src/screens/SalonsScreen';
// Keep only mounted controls and text, including updates from memoized children.
type ElementProps = {
  onChangeText?: (name: string) => void;
  onToggle?: (value: boolean) => void;
  value?: unknown;
  style?: (state: { pressed: boolean }) => object[];
  numberOfLines?: number;
  allowFontScaling?: boolean;
  role?: string;
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  onPress?: () => void;
};
const mockMounted = new Set<ElementProps>();
function mockElement(props: ElementProps) {
  const React = jest.requireActual<typeof import('react')>('react');
  React.useEffect(() => {
    mockMounted.add(props);
    return () => {
      mockMounted.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: () => null,
  SafeAreaView: () => null,
}));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 844, fontScale: 2, scale: 1 }),
  Pressable: mockElement,
  View: mockElement,
  TextInput: mockElement,
  Text: mockElement,
}));
jest.mock('../src/ui', () => ({
  ...jest.requireActual<object>('../src/ui'),
  Button: mockElement,
  Pressable: mockElement,
  Heading: mockElement,
  Card: mockElement,
  ErrorText: mockElement,
}));

jest.mock('../src/formFields', () => ({ FormField: mockElement }));
jest.mock('../src/FormScrollView', () => ({ FormScrollView: mockElement }));
const t = DICTIONARIES.pl;
const date = '2026-12-23';
const salon: SalonChoice = {
  orgId: 'org',
  orgName: 'Studio',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'owner',
  currency: 'PLN',
};
let root: { render(node: ReactNode): void; unmount(): void };
let api: BusinessApi;
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
  api = new BusinessApi('', { get: async () => null, set: async () => {} });
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
jest.mock('../src/screens/HoursRow', () => ({ HoursRow: mockElement }));
jest.mock('../src/screens/StaffProfileSection', () => ({ StaffProfileSection: () => null }));
jest.mock('../src/screens/StaffDragHandle', () => ({ StaffDragHandle: () => null }));

const anna = { id: 'anna', displayName: 'Anna', active: true, sortOrder: 0 } as StaffList[number];
const p = t.staffProfile;
const find = (name: string) =>
  [...mockMounted].find((c) => c.label === name || c.accessibilityLabel === name);
const press = async (name: string) => {
  await act(async () => {
    find(name)!.onPress!();
  });
};
async function mount() {
  await act(async () =>
    root.render(
      h(TeamHoursScreen, { api, t, salon, today: date, locale: 'pl', onBack: jest.fn() }),
    ),
  );
}
async function startAdding() {
  await mount();
  await press(p.add);
  await act(async () => find(p.newName)!.onChangeText!('Anna'));
}

it('opens an empty week from a labelled, flexible row at 320px and 200% and saves once', async () => {
  const displayName = 'Anna Kowalska '.repeat(5).trim();
  jest.spyOn(api, 'staff').mockResolvedValue([{ ...anna, displayName }]);
  const hours = { timezone: 'Europe/Warsaw', weekly: [], overrides: [] };
  const read = jest.spyOn(api, 'workingHours').mockResolvedValue(hours);
  jest.spyOn(api, 'timeOff').mockResolvedValue([]);
  const save = jest
    .spyOn(api, 'setWorkingHours')
    .mockImplementation(async (_org, _loc, _id, weekly) => ({ ...hours, weekly }));
  await mount();
  const row = find(displayName)!;
  expect(row.accessibilityRole).toBe('button');
  expect(row.style!({ pressed: false })[0]).toMatchObject({ flex: 1, minWidth: 0, minHeight: 44 });
  const name = [...mockMounted].find((c) => c.children === displayName)!;
  expect(name.numberOfLines).toBeUndefined();
  expect(name.allowFontScaling).not.toBe(false);
  await press(displayName);
  expect(read).toHaveBeenCalledWith('org', 'loc', 'anna');
  const days = [...mockMounted].filter((c) => c.onToggle);
  expect(days).toHaveLength(7);
  expect(days.every((day) => day.value === null && day.label)).toBe(true);
  await act(async () => days[0]!.onToggle!(true));
  const submit = find(t.schedule.saveWeek)!.onPress!;
  await act(async () => {
    submit();
    submit();
  });
  expect(save).toHaveBeenCalledTimes(1);
});

it.each([
  [null],
  [{ ...anna, id: '' }],
  [{ ...anna, displayName: ' ' }],
  [anna, anna],
  [{ ...anna, sortOrder: undefined }],
])('allows retry after an incomplete roster %#', async (...rows) => {
  jest
    .spyOn(api, 'staff')
    .mockResolvedValueOnce(rows as StaffList)
    .mockResolvedValue([]);
  await mount();
  expect(find(p.add)).toBeUndefined();
  await press(t.day.refresh);
  expect([...mockMounted].some((c) => c.children === t.schedule.noStaff)).toBe(true);
});

it('keeps the name after an incomplete creation response and checks the roster before retrying', async () => {
  jest.spyOn(api, 'staff').mockResolvedValueOnce([]).mockResolvedValue([anna]);
  jest.spyOn(api, 'services').mockResolvedValue([]);
  const create = jest.spyOn(api, 'createStaff').mockResolvedValue({} as StaffList[number]);
  const read = jest
    .spyOn(api, 'workingHours')
    .mockResolvedValue({ timezone: 'UTC', weekly: [], overrides: [] });
  jest.spyOn(api, 'timeOff').mockResolvedValue([]);
  await startAdding();
  const submit = find(p.create)!.onPress!;
  await act(async () => {
    submit();
    submit();
  });
  expect(read).not.toHaveBeenCalled();
  expect(find(p.newName)?.value).toBe('Anna');
  await press(p.create);
  expect(read).toHaveBeenCalledWith('org', 'loc', 'anna');
  expect(create).toHaveBeenCalledTimes(1);
});

it('does not start a write if services arrive after leaving the screen', async () => {
  jest.spyOn(api, 'staff').mockResolvedValue([]);
  let finish!: () => void;
  jest.spyOn(api, 'services').mockReturnValue(
    new Promise((resolve) => {
      finish = () => resolve([]);
    }),
  );
  const create = jest.spyOn(api, 'createStaff').mockResolvedValue(anna);
  await startAdding();
  await press(p.create);
  await act(async () => root.render(null));
  await act(async () => finish());
  expect(create).not.toHaveBeenCalled();
});

it('retries an incomplete service list without submitting a missing service id', async () => {
  jest.spyOn(api, 'staff').mockResolvedValue([]);
  const services = jest
    .spyOn(api, 'services')
    .mockResolvedValueOnce([{ active: true }] as Awaited<ReturnType<BusinessApi['services']>>)
    .mockResolvedValue([]);
  const create = jest.spyOn(api, 'createStaff').mockResolvedValue(anna);
  jest.spyOn(api, 'workingHours').mockResolvedValue({ timezone: 'UTC', weekly: [], overrides: [] });
  jest.spyOn(api, 'timeOff').mockResolvedValue([]);
  await startAdding();
  await press(p.create);
  expect(create).not.toHaveBeenCalled();
  expect(find(p.newName)?.value).toBe('Anna');
  await press(p.create);
  expect(services).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenCalledTimes(1);
});
