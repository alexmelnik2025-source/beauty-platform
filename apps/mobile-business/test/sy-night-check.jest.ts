import { expect, it, jest } from '@jest/globals';
import { useContext, useEffect, useLayoutEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { useTabPage } from '../src/tabPage';
import { useReducedMotion } from '../src/useReducedMotion';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { visitProductsWords } from '../src/visitProductsWords';

jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useContext: jest.fn(),
  useState: jest.fn(),
  useEffect: jest.fn(),
  useLayoutEffect: jest.fn(),
}));
jest.mock('react-native', () => ({
  AccessibilityInfo: { addEventListener: jest.fn(), isReduceMotionEnabled: jest.fn() },
}));

it('only the active nested page locks swiping, until its effect is cleaned up', () => {
  const setNested = jest.fn();
  const render = (active: boolean | null, nested: boolean) => {
    jest.mocked(useContext).mockReturnValue(active === null ? null : { active, setNested });
    expect(useTabPage(nested)).toBe(active ?? true);
    return jest.mocked(useLayoutEffect).mock.calls.at(-1)![0]();
  };
  expect(render(null, true)).toBeUndefined();
  expect(render(false, true)).toBeUndefined();
  expect(render(true, false)).toBeUndefined();
  expect(setNested).not.toHaveBeenCalled();
  const cleanup = render(true, true);
  expect(setNested.mock.calls).toEqual([[true]]);
  cleanup?.();
  expect(setNested.mock.calls).toEqual([[true], [false]]);
});

function mount(initial: Promise<boolean>) {
  const update = jest.fn();
  const remove = jest.fn();
  jest.mocked(useState).mockReturnValue([true, update]);
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValue(initial);
  const subscribe = jest.mocked(AccessibilityInfo.addEventListener);
  subscribe.mockReturnValue({ remove });
  expect(useReducedMotion()).toBe(true);
  expect(useState).toHaveBeenCalledWith(true);
  const cleanup = jest.mocked(useEffect).mock.calls.at(-1)![0]();
  const [event, change] = subscribe.mock.calls.at(-1)!;
  expect(event).toBe('reduceMotionChanged');
  return { update, remove, cleanup, change: change as (value: boolean) => void };
}

it('reads the setting, follows changes and removes the subscription', async () => {
  const { update, change, remove, cleanup } = mount(Promise.resolve(false));
  await Promise.resolve();
  change(true);
  expect(update.mock.calls).toEqual([[false], [true]]);
  cleanup?.();
  expect(remove).toHaveBeenCalledTimes(1);
});

it('ignores a stale initial reading after a change or unmount', async () => {
  const live = mount(Promise.resolve(false));
  live.change(true);
  const gone = mount(Promise.resolve(false));
  gone.cleanup?.();
  await Promise.resolve();
  expect(live.update.mock.calls).toEqual([[true]]);
  expect(gone.update).not.toHaveBeenCalled();
  live.cleanup?.();
});

it('keeps motion reduced on a failed read and still handles changes', async () => {
  const { update, change, cleanup } = mount(Promise.reject(new Error('unavailable')));
  await Promise.resolve();
  expect(update).not.toHaveBeenCalled();
  change(false);
  expect(update).toHaveBeenCalledWith(false);
  cleanup?.();
});

it.each(LOCALES)('has localized visit, day and shop labels in %s', (locale) => {
  const { day, newVisit: n, navigation, businessMenu, visit } = DICTIONARIES[locale];
  const labels = [
    day.summary,
    day.waiting,
    day.ifAll,
    day.previousMonth,
    day.nextMonth,
    visit.close,
    n.beforeWork,
    n.afterWork,
    n.outsideWork,
    n.startTime,
    n.save,
    navigation.shopSettingsTab,
    businessMenu.shopSettings,
    visitProductsWords[locale],
  ];
  for (const label of labels) expect(label).toMatch(/\S/);
  expect(new Set([n.beforeWork, n.afterWork, n.outsideWork]).size).toBe(3);
});

it.each(
  Object.entries({
    pl: 'Klient chce kupić:',
    en: 'Client wants to buy:',
    uk: 'Клієнт хоче купити:',
    ru: 'Клиент хочет купить:',
    lt: 'Klientas nori pirkti:',
    de: 'Kaufwunsch:',
    fr: 'Le client souhaite acheter :',
    es: 'El cliente quiere comprar:',
    it: 'Il cliente vuole acquistare:',
    pt: 'O cliente quer comprar:',
  }),
)('says what the client wants to buy in %s', (locale, words) => {
  expect(visitProductsWords[locale as keyof typeof visitProductsWords]).toBe(words);
});
