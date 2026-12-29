import {
  act,
  Children,
  createElement,
  isValidElement,
  type JSXElementConstructor,
  type ReactNode,
} from 'react';
import { View } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, type MonthlyGoal, type MyAnalysis } from '../src/api';
import { FormField } from '../src/formFields';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { ru } from '../src/locales/ru';
import { MonthlyGoalSection } from '../src/screens/MonthlyGoalSection';
import { Button, ErrorText, Pressable } from '../src/ui';

vi.mock('react-native', () => vi.importActual('react-native-web'));

const period = {
  from: '2026-12-01',
  to: '2026-12-31',
  totalGrosze: 2900,
  servicesGrosze: 2900,
  tipsGrosze: 0,
  productsGrosze: 0,
};
const data: MyAnalysis = {
  today: period.to,
  currency: 'PLN',
  staffName: 'Anna',
  own: true,
  goal: { amountGrosze: 10000, version: 3 },
  current: period,
  previous: period,
  previousToDate: period,
  returning: [],
};

function elements<P>(node: ReactNode, type: JSXElementConstructor<P>): P[] {
  return Children.toArray(node).flatMap((child): P[] => {
    if (!isValidElement<{ children?: ReactNode }>(child)) return [];
    const nested = elements(child.props.children, type);
    return child.type === type ? [child.props as P, ...nested] : nested;
  });
}

afterEach(() => vi.unstubAllGlobals());

async function mount(initial = data, locale: keyof typeof DICTIONARIES = 'ru') {
  const { createRoot } = await vi.importActual<{
    createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
  }>('react-dom/client');
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
  const save = vi.fn<(goal: MonthlyGoal) => Promise<MonthlyGoal>>();
  const reload = vi.fn<() => Promise<MyAnalysis>>();
  const onChange = vi.fn<(next: MyAnalysis) => void>();
  let tree: ReactNode;
  function Probe() {
    tree = MonthlyGoalSection({
      data: initial,
      locale,
      t: DICTIONARIES[locale],
      save,
      reload,
      onChange,
    });
    return null;
  }
  act(() => root.render(createElement(Probe)));
  return {
    save,
    reload,
    onChange,
    find: <P>(type: JSXElementConstructor<P>) => elements(tree, type),
    close: () => act(() => root.unmount()),
  };
}

it.each([
  [2900, '29%'],
  [2899, '28%'],
  [-100, '0%'],
  [11000, '100%'],
] as const)(
  'shows bounded whole progress for %i grosze in a read-only report',
  async (totalGrosze, width) => {
    const { find, close } = await mount({
      ...data,
      own: false,
      current: { ...period, totalGrosze },
    });
    try {
      expect(find(Pressable)).toHaveLength(0);
      expect(find(Button)).toHaveLength(0);
      expect(
        find(View).some(
          ({ style }) => Array.isArray(style) && style.some((part) => part?.width === width),
        ),
      ).toBe(true);
    } finally {
      close();
    }
  },
);

it.each(LOCALES)('labels the edit button and amount field in %s', async (locale) => {
  const { find, close } = await mount(data, locale);
  try {
    const w = DICTIONARIES[locale].analysis.goal;
    const edit = find(Pressable)[0]!;
    expect(edit.accessibilityRole).toBe('button');
    expect(edit.accessibilityLabel).toBe(w.edit);
    act(() => {
      edit.onPress!({} as never);
    });
    expect(find(FormField)[0]).toMatchObject({ accessibilityLabel: w.title, value: '100' });
  } finally {
    close();
  }
});

it.each([2, 3, 4])('handles version %i after a conflict on version 3', async (version) => {
  const { find, close, save, reload, onChange } = await mount();
  try {
    act(() => {
      find(Pressable)[0]!.onPress!({} as never);
    });
    act(() => {
      find(FormField)[0]!.onChangeText!('123,45');
    });
    const latest = { ...data, goal: { amountGrosze: version === 3 ? 10000 : 20000, version } };
    save.mockRejectedValueOnce(new ApiError(409, 'conflict'));
    reload.mockResolvedValueOnce(latest);
    const submit = () =>
      act(async () => {
        await find(Button)
          .find((b) => b.label === ru.analysis.goal.save)!
          .onPress();
      });
    await submit();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({ amountGrosze: 12345, version: 3 });
    if (version > 3) {
      expect(onChange).toHaveBeenCalledWith(latest);
      expect(find(FormField)).toHaveLength(0);
      expect(find(ErrorText)[0]?.children).toBe(ru.analysis.goal.conflict);
    } else {
      expect(onChange).not.toHaveBeenCalled();
      expect(find(FormField)[0]?.value).toBe('123,45');
      expect(find(ErrorText)[0]?.children).toBe(ru.error.generic);
      reload.mockResolvedValueOnce({ ...data, goal: { amountGrosze: null, version: 4 } });
      save.mockRejectedValueOnce(new ApiError(409, 'conflict'));
      await submit();
      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({ goal: { amountGrosze: null, version: 4 } }),
      );
    }
  } finally {
    close();
  }
});
