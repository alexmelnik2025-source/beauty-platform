import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { BusinessApi } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { ClientsScreen } from '../src/screens/ClientsScreen';

type NodeProps = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: object;
  'aria-checked'?: boolean;
  label?: string;
  a11yLabel?: string;
  onPress?: () => void;
  style?: object;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  scrollEnabled?: boolean;
  isScrollView?: boolean;
  accessibilityViewIsModal?: boolean;
};
const mockMounted = new Set<NodeProps>();
function mockNode(props: NodeProps) {
  const React = jest.requireActual<typeof import('react')>('react');
  React.useEffect(() => {
    mockMounted.add(props);
    return () => {
      mockMounted.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
  FlatList: ({ ListHeaderComponent }: { ListHeaderComponent: ReactNode }) => ListHeaderComponent,
  View: mockNode,
  Modal: mockNode,
  ScrollView: (props: NodeProps) => mockNode({ ...props, isScrollView: true }),
  TextInput: mockNode,
  Text: mockNode,
}));
jest.mock('../src/ui', () => ({
  ...jest.requireActual<object>('../src/ui'),
  Button: mockNode,
  Pressable: mockNode,
  Heading: mockNode,
  ErrorText: mockNode,
}));

const t = DICTIONARIES.en;
const c = t.clients;
const tag = 'First visit after a long break';
const tagLabel = tag + ' · 3';
let root: { render(node: ReactNode): void; unmount(): void };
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
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

async function mount() {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const read = jest.spyOn(api, 'customers').mockResolvedValue([]);
  jest.spyOn(api, 'customerTags').mockResolvedValue({
    tags: [
      { tag, clients: 3 },
      { tag: 'Invalid', clients: -1 },
    ],
  });
  jest.spyOn(api, 'customerSegments').mockResolvedValue({
    birthdays: 1,
    consented: 2,
    newcomers: 3,
    overdue: 4,
    noShows: -1,
    once: 0,
  });
  await act(async () =>
    root.render(
      createElement(ClientsScreen, {
        api,
        t,
        locale: 'en',
        timeZone: 'Europe/Warsaw',
        onBack: jest.fn(),
        salon: {
          orgId: 'org',
          orgName: 'Studio',
          locationId: 'loc',
          locationName: 'Salon',
          city: '',
          role: 'owner',
          currency: 'PLN',
        },
      }),
    ),
  );
  return read;
}

function control(name: string, role?: string) {
  const node = [...mockMounted].find(
    (p) =>
      p.onPress &&
      (!role || p.accessibilityRole === role) &&
      (p.accessibilityLabel ?? p.a11yLabel ?? p.label) === name,
  );
  if (!node?.onPress) throw new Error('Missing control: ' + name);
  return { ...node, onPress: node.onPress };
}
const press = (name: string) => act(async () => control(name).onPress());
function checked(name: string, role: 'switch' | 'radio', value: boolean) {
  expect(control(name, role)).toMatchObject({
    accessibilityState: { checked: value },
    'aria-checked': value,
  });
}

it('combines all eight filters and resets even the quick switches and hidden sort after reopening', async () => {
  const read = await mount();
  const defaults = read.mock.calls[0]!.slice(0, -1);
  const inactive = fill(c.inactiveDays, { days: '180' });
  const switches = [c.birthdays + ' · 1', c.consented + ' · 2', c.missed, c.once + ' · 0'];
  await press(c.filters + ' (0)');
  await press(c.sortVisits);
  checked(c.sortVisits, 'radio', true);
  await press(inactive);
  await press(tagLabel);
  for (const label of switches) await press(label);
  await press(c.showResults + ' (0)');
  await press(c.newcomers + ' · 3');
  await press(c.overdue + ' · 4');
  expect(read.mock.calls.at(-1)?.slice(0, -1)).toEqual([
    'org',
    '',
    50,
    180,
    tag,
    7,
    true,
    30,
    true,
    true,
    true,
    0,
    'name',
  ]);
  await press(c.filters + ' (8)');
  for (const label of switches) checked(label, 'switch', true);
  checked(tagLabel, 'radio', true);
  checked(inactive, 'radio', true);
  expect([...mockMounted].some((p) => p.accessibilityLabel === c.sortVisits)).toBe(false);
  await press(c.clearFilters);
  expect(read.mock.calls.at(-1)?.slice(0, -1)).toEqual(defaults);
  for (const label of [c.allTags, c.inactiveAll, c.sortName]) checked(label, 'radio', true);
  for (const label of [...switches, c.newcomers + ' · 3', c.overdue + ' · 4'])
    checked(label, 'switch', false);
  expect(control(c.filters + ' (0)')).toBeDefined();
});

it('keeps an unknown count distinct from zero and announces full names, hints and actions', async () => {
  await mount();
  expect(control(c.newcomers + ' · 3', 'switch')).toMatchObject({
    accessibilityHint: c.newcomersHint,
  });
  await press(c.filters + ' (0)');
  expect(control(t.clientCard.cancel)).toMatchObject({ label: '×' });
  expect(control(c.missed, 'switch')).toMatchObject({ accessibilityHint: c.missedHint });
  expect(control(c.once + ' · 0', 'switch')).toMatchObject({ accessibilityHint: c.onceHint });
  expect([...mockMounted].some((p) => p.accessibilityLabel?.startsWith('Invalid'))).toBe(false);
  await press(c.missed);
  checked(c.missed, 'switch', true);
  await press(t.clientCard.cancel);
  const remove = control(c.missed + ' ×', 'button');
  expect(remove.accessibilityState).toBeUndefined();
  expect(remove['aria-checked']).toBeUndefined();
  await act(async () => remove.onPress());
  expect(control(c.filters + ' (0)')).toBeDefined();
});

it('allows long tag labels to grow in wrapping, scrollable groups at 320 px and 200% font scale', async () => {
  await mount();
  await press(c.filters + ' (0)');
  const nodes = [...mockMounted];
  const group = nodes.find(
    (p) => p.accessibilityRole === 'radiogroup' && p.accessibilityLabel === c.tagFilter,
  );
  expect(StyleSheet.flatten(group?.style)).toMatchObject({
    flexDirection: 'row',
    flexWrap: 'wrap',
  });
  const caption = nodes.find((p) => p.children === tagLabel);
  expect(caption).toBeDefined();
  expect(caption?.numberOfLines).toBeUndefined();
  expect(caption?.allowFontScaling).not.toBe(false);
  const chip = StyleSheet.flatten(control(tagLabel, 'radio').style);
  expect(chip).toMatchObject({ maxWidth: '100%', minHeight: 44 });
  expect(chip).not.toHaveProperty('height');
  const scroll = nodes.find((p) => p.isScrollView);
  expect(scroll).toBeDefined();
  expect(scroll?.scrollEnabled).not.toBe(false);
  const sheet = nodes.find((p) => p.accessibilityViewIsModal);
  expect(StyleSheet.flatten(sheet?.style)).toMatchObject({ maxHeight: '90%' });
});
