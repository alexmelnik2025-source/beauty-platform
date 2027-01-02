import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { SwitchProps, TextInputProps } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi, type SalonDayPlan, type SalonPlanSettings } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { pl } from '../src/locales/pl';
import {
  parsePlanAmount,
  planBar,
  planBody,
  planChanged,
  planFigures,
  planForm,
  planMissing,
  planProgress,
  shorterDay,
  shorterGoal,
  validDayPlan,
} from '../src/salonPlan';
import { salonPlanWords } from '../src/salonPlanWords';
import { DayPlanRow } from '../src/screens/DayPlanScreen';
import { SalonGoalsScreen } from '../src/screens/SalonGoalsScreen';

const inputs = new Map<string, TextInputProps>();
const switches = new Map<string, SwitchProps>();
const buttons = new Map<string, () => void>();
const messages = new Map<string, ReactNode>();

function passthrough({ children }: { children: ReactNode }) {
  return children;
}
function useCapture<T>(map: Map<string, T>, key: string, value: T) {
  useLayoutEffect(() => {
    map.set(key, value);
    return () => {
      map.delete(key);
    };
  }, [map, key, value]);
  return null;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  View: passthrough,
  Text: ({ role, children }: { role?: string; children: ReactNode }) =>
    useCapture(messages, role ?? 'text', children),
  ScrollView: passthrough,
  KeyboardAvoidingView: passthrough,
  Modal: passthrough,
  Switch: (props: SwitchProps) => useCapture(switches, props.accessibilityLabel!, props),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../src/formFields', () => ({
  FormField: (props: TextInputProps & { error?: string }) => {
    useCapture(inputs, props.accessibilityLabel!, props);
    return useCapture(messages, 'field', props.error);
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  switchTouchTarget: {},
  Pressable: ({
    accessibilityLabel,
    onPress,
    children,
  }: {
    accessibilityLabel?: string;
    onPress: () => void;
    children: ReactNode;
  }) => {
    useCapture(buttons, accessibilityLabel ?? '', onPress);
    return children;
  },
  Button: ({ label, onPress }: { label: string; onPress: () => void }) =>
    useCapture(buttons, label, onPress),
  ErrorText: ({ children }: { children: ReactNode }) => useCapture(messages, 'error', children),
}));
vi.mock('../src/FormScrollView', () => ({ FormScrollView: passthrough }));
vi.mock('../src/screens/DaySummaryScreen', () => ({ DaySummaryScreen: passthrough }));
vi.mock('../src/screens/HistoryScreen', () => ({ withNetworkTimeout: (p: unknown) => p }));
vi.mock('../src/screens/MonthCalendar', () => ({
  MonthCalendar: (props: { onPick: (date: string) => void }) =>
    useCapture(buttons, 'pick', () => props.onPick('2027-01-10')),
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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

const plain = (text: unknown) => String(text).replace(/[\u00a0\u202f]/g, ' ');
const w = salonPlanWords.pl;
const person = (id: string, target: number | null, booked: number, earned: number) => ({
  id,
  displayName: id,
  start: 600,
  end: 1080,
  targetGrosze: target,
  bookedGrosze: booked,
  earnedGrosze: earned,
  visits: 3,
});
const day: SalonDayPlan = {
  date: '2027-01-02',
  today: '2027-01-02',
  currency: 'PLN',
  scope: 'location',
  visible: true,
  targetGrosze: 450_000,
  bookedGrosze: 440_000,
  earnedGrosze: 220_000,
  visits: 20,
  staff: [person('ilian', 100_000, 110_000, 66_000), person('max', 60_000, 48_000, 0)],
};
const settings: SalonPlanSettings = {
  version: 3,
  today: '2027-01-02',
  from: '2026-12-01',
  currency: 'PLN',
  fullDayMinutes: 480,
  amountGrosze: 100_000,
  staff: [
    { id: 'ilian', displayName: 'Ilian', amountGrosze: 130_000 },
    { id: 'alex', displayName: 'Alex', amountGrosze: null },
  ],
  staffSeesOwn: true,
  staffSeesAll: false,
};

describe('the numbers of the plan', () => {
  it('shows what is earned by now, and what is booked for a day ahead', () => {
    const show = (date: string, id?: string) => {
      const plan = { ...day, date };
      return plain(planProgress(plan, planFigures(plan, id)!, day.today, 'pl'));
    };
    expect(show('2027-01-02')).toBe('2 200 z 4 500 zł');
    expect(show('2027-01-03')).toBe('4 400 z 4 500 zł');
    expect(show('2027-01-02', 'ilian')).toBe('660 z 1 000 zł');
  });

  it('has nothing to show without the right, a goal or the person', () => {
    expect(planFigures({ ...day, visible: false })).toBeNull();
    expect(planFigures({ ...day, targetGrosze: null })).toBeNull();
    expect(planFigures({ ...day, targetGrosze: 0 })).toBeNull();
    expect(planFigures(day, 'nobody')).toBeNull();
  });

  it('counts what is missing from the booked money and keeps the bar inside', () => {
    expect(day.staff.map(planMissing)).toEqual([0, 12_000]);
    expect(planMissing(person('off', 0, 5_000, 0))).toBeNull();
    expect(planBar(day.staff[0]!)).toEqual({ earned: 60, booked: 100 });
    expect(planBar(day.staff[1]!)).toEqual({ earned: 0, booked: 80 });
    expect(planBar(person('empty', 0, 0, 0))).toEqual({ earned: 0, booked: 0 });
  });

  it('refuses an answer about another day or with broken money', () => {
    expect(validDayPlan(day, '2027-01-02')).toBe(true);
    expect(validDayPlan(day, '2027-01-03')).toBe(false);
    expect(validDayPlan({ ...day, earnedGrosze: 1.5 }, day.date)).toBe(false);
    expect(validDayPlan({} as SalonDayPlan, day.date)).toBe(false);
  });

  it('starts a change today or on the planned day, never in the past', () => {
    expect(planForm(settings).from).toBe('2027-01-02');
    expect(planForm({ ...settings, from: '2027-02-01' }).from).toBe('2027-02-01');
    expect(planChanged(settings, planForm(settings))).toBe(false);
    expect(planChanged(settings, { ...planForm(settings), staff: {} })).toBe(true);
  });

  it('sends only the specialists with their own amount, a zero included', () => {
    const form = { ...planForm(settings), staff: { alex: 0, gone: 5 } };
    expect(planBody(settings, form)).toEqual({
      version: 3,
      from: '2027-01-02',
      fullDayMinutes: 480,
      amountGrosze: 100_000,
      staff: [{ id: 'alex', amountGrosze: 0 }],
      staffSeesOwn: true,
      staffSeesAll: false,
    });
  });

  it('reads amounts and the example of a shorter day', () => {
    expect(['1000', '1 000,50', '0', ' ', 'x', '-5', '1000000'].map(parsePlanAmount)).toEqual([
      100_000,
      100_050,
      0,
      null,
      undefined,
      undefined,
      undefined,
    ]);
    expect(shorterDay(480)).toBe(240);
    expect(shorterGoal(planForm(settings))).toBe(50_000);
  });

  it('has the places for the numbers in every language', () => {
    for (const locale of LOCALES) {
      const words = salonPlanWords[locale];
      expect(words.of, locale).toMatch(/\{done\}.*\{plan\}/);
      expect(words.missing, locale).toContain('{amount}');
      for (const part of ['{earned}', '{booked}', '{target}'])
        expect(words.line, locale).toContain(part);
      expect(
        (DICTIONARIES[locale].history.actions as Record<string, string>)['location.plan_set'],
        locale,
      ).toBeTruthy();
    }
  });
});

describe('the line in the day summary', () => {
  const row = (plan: SalonDayPlan, owner: boolean) => {
    const onOpen = vi.fn();
    const onGoals = vi.fn();
    act(() =>
      root.render(
        createElement(DayPlanRow, { plan, today: day.today, locale: 'pl', owner, onOpen, onGoals }),
      ),
    );
    return { onOpen, onGoals, labels: [...buttons.keys()].map(plain) };
  };
  it('opens the plan, and the goals only for an owner who has none', () => {
    const shown = row(day, false);
    expect(shown.labels).toEqual(['Plan na dziś: 2 200 z 4 500 zł']);
    [...buttons.values()][0]!();
    expect(shown.onOpen).toHaveBeenCalled();
    const empty = { ...day, targetGrosze: null };
    expect(row(empty, false).labels).toEqual([]);
    const owner = row(empty, true);
    expect(owner.labels).toEqual([w.set]);
    buttons.get(w.set)!();
    expect(owner.onGoals).toHaveBeenCalled();
    // Nobody works today: a goal of 0 is not "no goals".
    expect(row({ ...day, targetGrosze: 0 }, true).labels).toEqual([]);
  });
});

describe('the goals of the owner', () => {
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    role: 'owner',
    orgName: 'Org',
    locationName: 'Salon',
    city: '',
    currency: 'PLN',
  } as const;
  async function mount(api: object) {
    await act(async () =>
      root.render(
        createElement(SalonGoalsScreen, {
          api: api as BusinessApi,
          salon,
          t: pl,
          locale: 'pl',
          back: 'Zespół',
          onBack,
        }),
      ),
    );
  }
  const onBack = vi.fn();
  beforeEach(() => onBack.mockClear());
  const press = (start: string) => {
    const [, run] = [...buttons].find(([label]) => plain(label).startsWith(start)) ?? [];
    if (!run) throw new Error(`no ${start} in ${[...buttons.keys()].join(' | ')}`);
    return act(async () => void (await run()));
  };
  const type = (text: string) => act(() => [...inputs.values()][0]!.onChangeText!(text));

  it('saves the salon’s amount, a person’s amount, the day and who sees it in one go', async () => {
    const savePlanSettings = vi.fn(async (_o: string, _l: string, body: { from: string }) => ({
      ...settings,
      ...body,
      staff: settings.staff.map((p) => ({ ...p, amountGrosze: p.id === 'alex' ? 60_000 : null })),
      version: 4,
    }));
    await mount({ planSettings: async () => settings, savePlanSettings });
    expect(buttons.has(pl.settings.save)).toBe(false);
    await press('Pełny dzień');
    await type('90x');
    await press(w.apply);
    expect(plain(messages.get('field'))).toBe('Wpisz kwotę od 0 do 100 000 zł');
    await type('1200');
    await press(`${w.hours}: 8 godz. 30 min`);
    await press(w.apply);
    await press('Ilian');
    await press(w.same);
    await press(w.add);
    await press('Alex');
    await type('600');
    await press(w.apply);
    await press(w.from);
    await press('pick');
    await act(async () => switches.get(w.seesAll)!.onValueChange!(true));
    await press(pl.settings.save);
    expect(savePlanSettings.mock.calls).toEqual([
      [
        'org',
        'loc',
        {
          version: 3,
          from: '2027-01-10',
          fullDayMinutes: 510,
          amountGrosze: 120_000,
          staff: [{ id: 'alex', amountGrosze: 60_000 }],
          staffSeesOwn: true,
          staffSeesAll: true,
        },
      ],
    ]);
    expect(messages.get('status')).toBe(pl.salon.saved);
    expect(buttons.has(pl.settings.save)).toBe(false);
  });

  it('shows the goals saved on another phone instead of overwriting them', async () => {
    const planSettings = vi
      .fn()
      .mockResolvedValueOnce(settings)
      .mockResolvedValueOnce({ ...settings, version: 4, staffSeesOwn: false });
    const savePlanSettings = vi.fn().mockRejectedValue(new ApiError(409, 'x', 'VERSION_CONFLICT'));
    await mount({ planSettings, savePlanSettings });
    await act(async () => switches.get(w.seesAll)!.onValueChange!(true));
    await press(pl.settings.save);
    expect(messages.get('error')).toBe(w.conflict);
    expect(switches.get(w.seesOwn)!.value).toBe(false);
    expect(switches.get(w.seesAll)!.value).toBe(false);
    expect(savePlanSettings).toHaveBeenCalledTimes(1);
  });

  it('keeps what was typed when the save fails, and asks before leaving', async () => {
    await mount({
      planSettings: async () => settings,
      savePlanSettings: vi.fn().mockRejectedValue(new ApiError(500, 'x')),
    });
    await act(async () => switches.get(w.seesAll)!.onValueChange!(true));
    await press(pl.settings.save);
    expect(messages.get('error')).toBeTruthy();
    expect(switches.get(w.seesAll)!.value).toBe(true);
    await press('Zespół');
    expect(onBack).not.toHaveBeenCalled();
    await press(pl.settings.dontSave);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('can be opened again after the first read failed', async () => {
    const planSettings = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(500, 'x'))
      .mockResolvedValueOnce(settings);
    await mount({ planSettings });
    expect(messages.get('error')).toBeTruthy();
    await press(pl.retry);
    expect(switches.get(w.seesOwn)!.value).toBe(true);
  });
});
