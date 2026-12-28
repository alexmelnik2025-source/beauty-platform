import { afterEach, expect, it, jest } from '@jest/globals';
import React, { Children, isValidElement, type ReactNode } from 'react';
import { ApiError, type MonthlyGoal, type MyAnalysis } from '../src/api';
import { FormField } from '../src/formFields';
import { pl } from '../src/locales/pl';
import { OfflineError } from '../src/network';
import { MonthlyGoalSection } from '../src/screens/MonthlyGoalSection';
import { Button, ErrorText } from '../src/ui';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
afterEach(() => {
  jest.restoreAllMocks();
});

function elements<P>(node: ReactNode, type: React.JSXElementConstructor<P>): P[] {
  return Children.toArray(node).flatMap((child): P[] => {
    if (!isValidElement<{ children?: ReactNode }>(child)) return [];
    return child.type === type ? [child.props as P] : elements(child.props.children, type);
  });
}

function editor() {
  const save = jest.fn<(goal: MonthlyGoal) => Promise<MonthlyGoal>>(async (goal) => goal);
  const reload = jest.fn<() => Promise<MyAnalysis>>().mockRejectedValue(new OfflineError());
  const data = {
    own: true,
    goal: { amountGrosze: null, version: 0 },
    currency: 'PLN',
  } as MyAnalysis;
  const state: unknown[] = [];
  let cursor = 0;
  jest.spyOn(React, 'useEffect').mockImplementation(() => {});
  jest.spyOn(React, 'useRef').mockImplementation((initial) => {
    const i = cursor++;
    if (i === state.length) state.push({ current: initial });
    return state[i] as React.RefObject<unknown>;
  });
  jest.spyOn(React, 'useState').mockImplementation(<S>(initial?: S) => {
    const i = cursor++;
    if (i === state.length) state.push(initial);
    return [
      state[i] as S,
      (next: unknown) => {
        state[i] = typeof next === 'function' ? next(state[i]) : next;
      },
    ];
  });
  const render = () => {
    cursor = 0;
    const tree = MonthlyGoalSection({
      data,
      t: pl,
      locale: 'pl',
      save,
      reload,
      onChange: jest.fn(),
    });
    return {
      field: elements(tree, FormField)[0],
      buttons: elements(tree, Button),
      error: elements(tree, ErrorText)[0]?.children,
    };
  };
  render().buttons[0]!.onPress();
  render().field!.onChangeText!('123');
  return { save, render };
}

it('shares one pending write between keyboard and save before rerender', async () => {
  const { save, render } = editor();
  const { field, buttons } = render();
  const pending = buttons[0]!.onPress();
  field!.onSubmitEditing!({} as never);
  await pending;
  expect(save).toHaveBeenCalledTimes(1);
});

it('reports a lost connection while reloading a conflict and keeps the draft for retry', async () => {
  const { save, render } = editor();
  save.mockRejectedValueOnce(new ApiError(409, 'conflict'));
  await render().buttons[0]!.onPress();
  const retry = render();
  expect(retry.error).toBe(pl.error.network);
  expect(retry.field!.value).toBe('123');
  await retry.buttons[0]!.onPress();
  expect(save).toHaveBeenCalledTimes(2);
});

it('clears a failed write when the specialist cancels', async () => {
  const { save, render } = editor();
  save.mockRejectedValueOnce(new OfflineError());
  await render().buttons[0]!.onPress();
  expect(render().error).toBe(pl.error.network);
  render().buttons[1]!.onPress();
  expect(render().error).toBeFalsy();
});
