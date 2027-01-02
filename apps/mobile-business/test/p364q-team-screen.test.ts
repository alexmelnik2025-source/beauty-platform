import type { SalonChoice } from '../src/screens/SalonsScreen';
import { act, Children, createElement, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { OfflineError } from '../src/network';
import { TeamScreen } from '../src/screens/TeamScreen';
import { salonPlanWords } from '../src/salonPlanWords';

const viewport = { width: 320, height: 640, scale: 1, fontScale: 2 };
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => viewport,
}));

// Run the screen's real hooks and capture the native content before layout.
let page: ReactNode;
vi.mock('../src/FormScrollView', () => ({
  FormScrollView: ({ children }: { children: ReactNode }) => {
    page = children;
    return null;
  },
}));
const goals = vi.hoisted(() => ({ props: undefined as GoalsProps | undefined }));
vi.mock('../src/screens/SalonGoalsScreen', () => ({
  SalonGoalsScreen: (props: GoalsProps) => {
    goals.props = props;
    return null;
  },
}));
type GoalsProps = { back: string; onBack: () => void; salon: SalonChoice };
type Root = { render(node: ReactNode): void; unmount(): void };
const { createRoot } = await vi.importActual<{ createRoot(container: object): Root }>(
  'react-dom/client',
);
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  root = createRoot({
    nodeType: 1,
    tagName: 'DIV',
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

type Control = {
  children?: ReactNode;
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  onPress?: () => void;
  style?: { height?: number; maxHeight?: number; minHeight?: number };
  allowFontScaling?: boolean;
  maxFontSizeMultiplier?: number;
  numberOfLines?: number;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}
function find(label: string) {
  return controls(page).find((c) =>
    [c.label, c.a11yLabel, c.accessibilityLabel, c.children].includes(label),
  );
}
async function press(label: string) {
  const button = find(label)!;
  expect(button.disabled).not.toBe(true);
  await act(async () => {
    button.onPress!();
  });
}

const z = t.team;
const member = {
  membershipId: 'm',
  role: 'manager',
  locationIds: ['loc'],
  user: { id: 'u', name: 'Katarzyna Nowak', email: 'manager@example.test' },
};
const anna = { id: 'a', active: true, displayName: 'Anna' };
async function mount(overrides: object, role = 'owner', onLinked = vi.fn()) {
  const api = {
    staff: async () => [anna],
    members: async () => [],
    invitations: async () => [],
    authed: async () => ({ staff: [] }),
    ...overrides,
  } as unknown as BusinessApi;
  await act(async () => {
    root.render(
      createElement(TeamScreen, {
        api,
        userId: 'self',
        onLinked,
        t,
        locale: 'pl',
        timeZone: 'Europe/Warsaw',
        onBack: vi.fn(),
        onOpenHours: vi.fn(),
        salon: {
          orgId: 'org',
          orgName: 'Salon',
          locationId: 'loc',
          locationName: 'Salon',
          city: '',
          currency: 'PLN',
          role: role as SalonChoice['role'],
        },
      }),
    );
  });
}

it('shows an empty team only after an offline roster retry completes', async () => {
  let finish!: (rows: unknown[]) => void;
  const staff = vi
    .fn()
    .mockRejectedValueOnce(new OfflineError())
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  const members = vi.fn().mockResolvedValue([]);
  await mount({ staff, members });
  expect(find(t.error.network)).toBeDefined();
  expect(find(z.none)).toBeUndefined();
  await press(t.day.refresh);
  expect(find(z.none)).toBeUndefined();
  await act(async () => finish([]));
  expect(find(z.none)).toBeDefined();
  expect(find(t.error.network)).toBeUndefined();
  expect(find(t.day.refresh)).toBeUndefined();
  expect(find(z.newPerson)?.disabled).toBe(false);
  expect(members).toHaveBeenCalledTimes(1);
});

it('keeps an unknown viewer role read-only even with a populated roster', async () => {
  const privateRead = vi.fn().mockResolvedValue([]);
  await mount({ members: privateRead, invitations: privateRead, authed: privateRead }, 'auditor');
  expect(privateRead).not.toHaveBeenCalled();
  expect(find(anna.displayName)).toBeDefined();
  expect(find(anna.displayName)?.onPress).toBeUndefined();
  expect(find(z.newPerson)).toBeUndefined();
  expect(find(t.rights.open)).toBeUndefined();
});

it('withholds access actions on an unknown member role and recovers in the open profile', async () => {
  const members = vi
    .fn()
    .mockResolvedValueOnce([{ ...member, role: 'auditor' }])
    .mockResolvedValue([member]);
  const staff = vi.fn().mockResolvedValue([{ ...anna, userId: member.user.id }]);
  await mount({ staff, members });
  expect(find(z.newPerson)?.disabled).toBe(true);
  await press(anna.displayName);
  await press(z.access);
  expect(find(z.remove)).toBeUndefined();
  expect(find(z.invite)).toBeUndefined();
  await press(t.day.refresh);
  expect(find(z.hasAccount + ' · ' + member.user.email)).toBeDefined();
  expect(find(z.remove)?.a11yLabel).toBe(z.remove + ': ' + anna.displayName);
  expect(staff).toHaveBeenCalledTimes(1);
});

it('removes the selected manager once on double confirmation and verifies a lost reply', async () => {
  const other = {
    ...member,
    membershipId: 'other',
    user: { ...member.user, id: 'other', name: 'Anna', email: 'other@example.test' },
  };
  const members = vi.fn().mockResolvedValueOnce([other, member]).mockResolvedValue([other]);
  const removeMember = vi.fn().mockRejectedValue(new OfflineError());
  await mount({ members, removeMember });
  await press(z.remove + ': ' + member.user.name);
  expect(removeMember).not.toHaveBeenCalled();
  const confirm = find(z.yes)!.onPress!;
  await act(async () => {
    confirm();
    confirm();
  });
  expect(removeMember).toHaveBeenCalledTimes(1);
  expect(removeMember).toHaveBeenCalledWith('org', 'm');
  expect(members).toHaveBeenCalledTimes(2);
  expect(find(z.removed)).toBeDefined();
  expect(find(member.user.name)).toBeUndefined();
  expect(find(z.remove + ': ' + other.user.name)).toBeDefined();
});

it('keeps similar long names flexible and individually selectable at 320px and 200%', async () => {
  const prefix = 'Aleksandra Kowalska-Wiśniewska '.repeat(8);
  const names = [prefix + 'A', prefix + 'B'];
  await mount({
    staff: async () => names.map((displayName, id) => ({ ...anna, id: String(id), displayName })),
  });
  for (const name of names) {
    const row = find(name)!;
    expect(row.accessibilityLabel).toBe(name);
    expect(row.style?.minHeight).toBeGreaterThanOrEqual(44);
    expect(row.style?.height).toBeUndefined();
    expect(row.style?.maxHeight).toBeUndefined();
    const [summary, text] = controls(row.children);
    expect(summary?.style).toMatchObject({ flex: 1, minWidth: 0 });
    expect(text?.children).toBe(name);
    expect(text?.numberOfLines).toBeUndefined();
    expect(text?.allowFontScaling).not.toBe(false);
    expect(text?.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(viewport.fontScale);
    await press(name);
    expect(find(name)?.children).toBe(name);
    expect(find(z.newPerson)).toBeUndefined();
    await press('‹ ' + z.title);
  }
});

it.each(['owner', 'manager'])(
  'links the %s from the existing access section once and updates the calendar',
  async (role) => {
    const linked = { ...anna, userId: 'self', locationId: 'loc' };
    const linkMyProfile = vi.fn().mockResolvedValue(linked);
    const onLinked = vi.fn();
    const invite = vi.fn();
    await mount({ linkMyProfile, invite }, role, onLinked);
    await press(anna.displayName);
    await press(z.access);
    const label = 'Połącz z moim kontem';
    const action = find(label)!;
    expect(action.a11yLabel).toBe(label + ': Anna');
    await act(async () => {
      action.onPress!();
      action.onPress!();
    });
    expect(linkMyProfile).toHaveBeenCalledTimes(1);
    expect(linkMyProfile).toHaveBeenCalledWith('org', 'loc', 'a');
    expect(invite).not.toHaveBeenCalled();
    expect(onLinked).toHaveBeenCalledWith([linked]);
    expect(find(label)).toBeUndefined();
    expect(find(z.invite)).toBeUndefined();
    expect(find(z.hasAccount)).toBeDefined();
  },
);

it('does not offer a second profile in the same location', async () => {
  await mount({
    staff: async () => [anna, { ...anna, id: 'b', displayName: 'Ola', userId: 'self' }],
  });
  await press(anna.displayName);
  await press(z.access);
  expect(find('Połącz z moim kontem')).toBeUndefined();
  expect(find(z.invite)).toBeDefined();
});

it('opens the goals of the salon from "Zespół" for the owner only', async () => {
  await mount({}, 'manager');
  expect(find(t.schedule.teamOpen)).toBeDefined();
  expect(find(salonPlanWords.pl.title)).toBeUndefined();

  await act(async () => root.render(null));
  await mount({});
  expect(goals.props).toBeUndefined();
  await press(salonPlanWords.pl.title);
  expect(goals.props).toMatchObject({ back: z.title, salon: { orgId: 'org', locationId: 'loc' } });
  page = null;
  await act(async () => goals.props!.onBack());
  expect(find(salonPlanWords.pl.title)).toBeDefined();
});
