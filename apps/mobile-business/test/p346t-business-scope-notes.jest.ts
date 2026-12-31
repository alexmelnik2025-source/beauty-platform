import { expect, it, jest } from '@jest/globals';
import {
  Children,
  createElement,
  useState,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from 'react';
import { StyleSheet, useWindowDimensions, type ViewProps } from 'react-native';
import { DICTIONARIES } from '../src/i18n';
import type { Notice } from '../src/notifications';
import { CalendarScope } from '../src/screens/CalendarScope';
import type { ClientFiltersSheet } from '../src/screens/ClientFiltersSheet';
import { NoticeIcon } from '../src/screens/NoticeIcon';
import { DayNotes, PaymentNote, TipAndNote } from '../src/screens/PaymentNote';

jest.mock('react-native', () => ({
  ...jest.requireActual<typeof import('react-native')>('react-native-web'),
  useWindowDimensions: jest.fn(),
}));
jest.mock('react', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  return { ...react, useState: jest.fn(react.useState) };
});
const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const t = DICTIONARIES.en;

it('updates the spoken scope and both radio states when the parent changes an open calendar', () => {
  const onChange = jest.fn();
  const { calendar, allStaff, myCalendar } = t.navigation;
  for (const own of [false, true]) {
    jest.mocked(useState).mockReturnValueOnce([true, jest.fn()]);
    const scope = CalendarScope({ t, own, onChange });
    const [trigger, sheet] = Children.toArray(scope.props.children) as [
      ReactElement,
      ReactElement<ComponentProps<typeof ClientFiltersSheet>>,
    ];
    expect(render(trigger)).toContain(`aria-label="${calendar}: ${own ? myCalendar : allStaff}"`);
    const options = Children.toArray(sheet.props.children).map(render);
    expect(options).toHaveLength(2);
    for (const [index, label] of [allStaff, myCalendar].entries()) {
      expect(options[index]).toContain(`aria-label="${label}"`);
      expect(options[index]).toContain('role="radio"');
      expect(options[index]).toContain(`aria-checked="${index === Number(own)}"`);
    }
  }
  expect(onChange).not.toHaveBeenCalled();
});

it('uses the silent information icon for an empty notification kind', () => {
  const draw = (type: string) =>
    render(createElement(NoticeIcon, { type: type as Notice['type'] }));
  const empty = draw('');
  expect(empty).toBe(draw('future.kind'));
  expect(empty).not.toBe(draw('appointment.created'));
  expect(empty).toMatch(/^<div[^>]*aria-hidden="true"/);
  expect(empty).not.toContain('aria-label');
});

it('distinguishes empty notes for different visits by their spoken button labels', () => {
  const save = jest.fn<() => Promise<void>>();
  const visits = ['09:00 Ada', '10:00 Ada'];
  const markup = render(
    visits.map((about) => createElement(PaymentNote, { key: about, t, note: '', about, save })),
  );
  for (const about of visits) {
    expect(markup).toContain(`aria-label="${t.checkout.noteAdd}: ${about}"`);
  }
  expect(render(createElement(PaymentNote, { t, note: '', about: '09:00 Ada' }))).toBe('');
});

it('keeps staff names with their own notes and skips an empty name', () => {
  const names: Record<string, string> = { a: 'Marta', b: '', c: 'Igor' };
  const notes = ['c', 'b', 'a'].map((staffId, index) => ({
    staffId,
    visitId: String(index),
    time: '10:00',
    customer: 'Ada',
    amountGrosze: 100,
    note: 'Receipt-' + index,
  }));
  const report = (staffName?: (id: string) => string | undefined) =>
    render(createElement(DayNotes, { t, notes, money: String, staffName }));
  const markup = report((id) => names[id]);
  expect(report(() => '')).toBe(report());
  expect(markup.match(/Igor|Marta|Receipt-\d/g)).toEqual([
    'Igor',
    'Receipt-0',
    'Receipt-1',
    'Marta',
    'Receipt-2',
  ]);
});

it('moves both blank fields to full rows at 200% without losing their accessible names', () => {
  const props = {
    t,
    currency: 'PLN',
    tip: '',
    note: '',
    setTip: jest.fn(),
    setNote: jest.fn(),
    badTip: false,
  };
  for (const fontScale of [1, 2]) {
    jest
      .mocked(useWindowDimensions)
      .mockReturnValue({ width: 400, height: 800, scale: 1, fontScale });
    const fields = TipAndNote(props);
    const rows = Children.toArray(fields.props.children) as ReactElement<ViewProps>[];
    expect(rows).toHaveLength(2);
    for (const [index, label] of [t.checkout.tip, t.checkout.note].entries()) {
      const row = rows[index]!;
      expect(StyleSheet.flatten(row.props.style)?.flexBasis === '100%').toBe(fontScale === 2);
      expect(render(row)).toContain(`aria-label="${label}"`);
    }
  }
});
