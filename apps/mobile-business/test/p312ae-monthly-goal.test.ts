import { Children, isValidElement, type JSXElementConstructor, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ApiError, type MonthlyGoal, type MyAnalysis } from '../src/api';
import { FormField } from '../src/formFields';
import { ru } from '../src/locales/ru';
import { MonthlyGoalSection } from '../src/screens/MonthlyGoalSection';
import { Button, ErrorText } from '../src/ui';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: () => {},
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => {
    const index = cursor++;
    if (index === state.length) state.push(initial);
    return [
      state[index],
      (value: unknown) => {
        state[index] = value;
      },
    ];
  },
}));
let state: unknown[];
let cursor: number;

function elements<P>(node: ReactNode, type: JSXElementConstructor<P>): P[] {
  return Children.toArray(node).flatMap((child): P[] => {
    if (!isValidElement<{ children?: ReactNode }>(child)) return [];
    return child.type === type ? [child.props as P] : elements(child.props.children, type);
  });
}

function setup(goal: unknown) {
  state = [];
  const data = { own: true, currency: 'PLN', goal } as MyAnalysis;
  const save = vi.fn<(goal: MonthlyGoal) => Promise<MonthlyGoal>>();
  const reload = vi.fn<() => Promise<MyAnalysis>>();
  const onChange = vi.fn();
  function render() {
    cursor = 0;
    const tree = MonthlyGoalSection({ data, t: ru, locale: 'ru', save, reload, onChange });
    return {
      buttons: elements(tree, Button),
      field: elements(tree, FormField)[0],
      error: elements(tree, ErrorText)[0]?.children,
    };
  }
  return { render, save, reload, onChange };
}

it.each([undefined, { amountGrosze: null }, { version: 1 }])(
  'does not offer to create a goal from incomplete data %j',
  (goal) => {
    const view = setup(goal).render();
    expect(view.buttons).toHaveLength(0);
    expect(view.error).toBe(ru.error.generic);
  },
);

it.each(['save', 'conflict'] as const)(
  'keeps the draft and allows retry after an incomplete %s response',
  async (step) => {
    const { render, save, reload, onChange } = setup({ amountGrosze: null, version: 0 });
    render().buttons[0]!.onPress();
    render().field!.onChangeText!('123,45');
    if (step === 'save') save.mockResolvedValueOnce({ amountGrosze: 12345 } as MonthlyGoal);
    else {
      save.mockRejectedValueOnce(new ApiError(409, 'conflict'));
      reload.mockResolvedValueOnce({ goal: { amountGrosze: 20000, version: 1 } } as MyAnalysis);
    }
    await render().buttons[0]!.onPress();
    expect(onChange).not.toHaveBeenCalled();
    const retry = render();
    expect(retry.field?.value).toBe('123,45');
    expect(retry.error).toBe(ru.error.generic);
    const saved = { amountGrosze: 12345, version: 1 };
    save.mockResolvedValueOnce(saved);
    await retry.buttons[0]!.onPress();
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ goal: saved }));
  },
);
