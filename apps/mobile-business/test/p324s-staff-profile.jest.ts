import { expect, it, jest } from '@jest/globals';
import { ApiError, type BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { StaffProfileSection } from '../src/screens/StaffProfileSection';

jest.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: 'View',
  Text: 'Text',
  Switch: 'Switch',
}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('../src/screens/ProfilePhotos', () => ({ Portfolio: 'Portfolio' }));
jest.mock('../src/formFields', () => ({ FormField: 'FormField' }));
jest.mock('../src/ui', () => ({
  Button: 'Button',
  Card: 'Card',
  ErrorText: 'ErrorText',
  Pressable: 'Pressable',
  colors: {},
}));
jest.mock('../src/screens/HistoryScreen', () => ({
  useScreenLifetime: () => ({}),
  withNetworkTimeout: (request: unknown) => request,
}));

// Keep hook values between renders and run the two initial reads once.
let cursor = 0;
let slots: unknown[] = [];
function mockState(initial: unknown) {
  const index = cursor++;
  if (index >= slots.length) slots.push(initial);
  return [
    slots[index],
    (next: unknown) => {
      slots[index] = typeof next === 'function' ? next(slots[index]) : next;
    },
  ] as const;
}

jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useState: (value: unknown) => mockState(value),
  useRef: (current: unknown) => mockState({ current })[0],
  useCallback: (fn: unknown) => fn,
  useEffect: (effect: () => void) => {
    const [mounted, mount] = mockState(false);
    if (!mounted) {
      mount(true);
      effect();
    }
  },
}));
jest.mock('../src/formDrafts', () => ({
  useFormDraft: () => mockState(null),
}));

type Control = {
  label?: string;
  accessibilityLabel?: string;
  children?: unknown;
  style?: { maxWidth?: string; flexShrink?: number }[];
  numberOfLines?: number;
  error?: string;
  value?: string;
  onChangeText: (value: string) => void;
  onPress: () => Promise<void>;
};

function controls(node: unknown): Control[] {
  if (Array.isArray(node)) return node.flatMap(controls);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const props = node.props as Control;
  return [props, ...controls(props.children)];
}

type Salon = Parameters<typeof StaffProfileSection>[0]['salon'];
const t = DICTIONARIES.ru;
const p = t.staffProfile;
const person = {
  id: 'a',
  displayName: 'Ada',
  active: true,
  version: 3,
  bio: null,
  customSpecialty: null,
  specialties: [],
  serviceIds: [],
};

async function openProfile(first: unknown = person) {
  slots = [];
  const staff = jest.fn<() => Promise<unknown>>().mockResolvedValue([first]);
  const updateStaff = jest.fn<() => Promise<unknown>>();
  const setStaffServices = jest.fn<() => Promise<unknown>>();
  const service = { id: 'cut', active: true, name: 'Очень длинная услуга '.repeat(12) };
  const api = { staff, updateStaff, setStaffServices, services: async () => [service] };
  const onSaved = jest.fn();
  function render() {
    cursor = 0;
    return controls(
      StaffProfileSection({
        api: api as unknown as BusinessApi,
        salon: { orgId: 'o', locationId: 'l' } as Salon,
        staffId: person.id,
        t,
        onRenamed: jest.fn(),
        onSaved,
      }),
    );
  }
  render();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const find = (label: string) =>
    render().find((item) => item.label === label || item.accessibilityLabel === label);
  const field = (label: string) => {
    const item = find(label);
    if (!item) throw new Error(label);
    return item;
  };
  return { staff, updateStaff, setStaffServices, onSaved, field, find, service };
}

it('keeps an incomplete profile closed until a successful retry', async () => {
  const { staff, find, field } = await openProfile({ ...person, active: undefined });
  expect(find(p.edit)).toBeUndefined();
  staff.mockResolvedValue([null, person]);
  await field(t.retry).onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(find(p.edit)).toBeDefined();
});

it('keeps errors on the affected fields and clears only the corrected one', async () => {
  const { field, updateStaff } = await openProfile();
  await field(p.edit).onPress();
  field(p.name).onChangeText('   ');
  field(p.bio).onChangeText('a'.repeat(501));
  await field(p.save).onPress();
  expect(field(p.name).error).toBe(p.noName);
  expect(field(p.bio).error).toBe(t.services.problem.description);
  expect(updateStaff).not.toHaveBeenCalled();
  field(p.name).onChangeText('Eva');
  expect(field(p.name).error).toBeUndefined();
  expect(field(p.bio).error).toBeTruthy();
  field(p.bio).onChangeText('Hello');
  const details = [{ path: 'bio', message: 'invalid' }];
  updateStaff.mockRejectedValue(new ApiError(400, '', 'VALIDATION_ERROR', details));
  await field(p.save).onPress();
  expect(field(p.bio).error).toBe(t.error.generic);
  field(p.bio).onChangeText('Hi');
  expect(field(p.bio).error).toBeUndefined();
});

it('verifies a partial PATCH before retrying and never sends it twice', async () => {
  const { field, staff, updateStaff, onSaved } = await openProfile();
  await field(p.edit).onPress();
  field(p.name).onChangeText('Eva');
  updateStaff.mockResolvedValue({ displayName: 'Eva' });
  const save = field(p.save).onPress;
  await Promise.all([save(), save()]);
  expect(updateStaff).toHaveBeenCalledTimes(1);
  expect(onSaved).not.toHaveBeenCalled();
  expect(field(p.name).value).toBe('Eva');
  staff.mockResolvedValue([{ ...person, version: 4, displayName: 'Eva' }]);
  await field(p.save).onPress();
  expect(updateStaff).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it('keeps the full service label and checks a lost PUT before repeating it', async () => {
  const { field, staff, service, setStaffServices, onSaved } = await openProfile();
  await field(p.edit).onPress();
  const checkbox = field(service.name);
  const label = controls(checkbox.children).find((item) => item.children === service.name);
  expect(label?.style).toContainEqual({ flexShrink: 1 });
  expect(label?.numberOfLines).toBeUndefined();
  const chip = field(p.names.hairdresser);
  expect(chip.style?.[0]?.maxWidth).toBe('100%');
  await checkbox.onPress();
  setStaffServices.mockResolvedValue(null);
  await field(p.save).onPress();
  expect(onSaved).not.toHaveBeenCalled();
  staff.mockResolvedValue([{ ...person, serviceIds: [service.id] }]);
  await field(p.save).onPress();
  expect(setStaffServices).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it('retries a disconnected PATCH only after checking the server version', async () => {
  const { field, staff, updateStaff, onSaved } = await openProfile();
  await field(p.edit).onPress();
  field(p.bio).onChangeText('Hello');
  updateStaff.mockRejectedValueOnce(new Error('offline'));
  await field(p.save).onPress();
  expect(field(p.bio).value).toBe('Hello');
  updateStaff.mockResolvedValue({ ...person, version: 4, bio: 'Hello' });
  await field(p.save).onPress();
  expect(staff).toHaveBeenCalledTimes(2);
  expect(updateStaff).toHaveBeenCalledTimes(2);
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it('never sends a profile change without a version', async () => {
  const { field, updateStaff, staff } = await openProfile({ ...person, version: undefined });
  await field(p.edit).onPress();
  field(p.name).onChangeText('Eva');
  await field(p.save).onPress();
  expect(updateStaff).not.toHaveBeenCalled();
  expect(field(p.name).value).toBe('Eva');
  staff.mockResolvedValue([person]);
  await field(p.save).onPress();
  expect(updateStaff).not.toHaveBeenCalled();
  updateStaff.mockResolvedValue({ ...person, displayName: 'Eva', version: 4 });
  await field(p.save).onPress();
  expect(updateStaff).toHaveBeenCalledTimes(1);
});
