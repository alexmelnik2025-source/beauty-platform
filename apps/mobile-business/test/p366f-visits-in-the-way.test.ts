import { createElement, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, type ViewProps } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import { calendarVisit } from '../src/calendarVisit';
import { colors } from '../src/colors';
import { DICTIONARIES, fill } from '../src/i18n';
import { VisitsInTheWay } from '../src/VisitsInTheWay';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, height: 480, scale: 1, fontScale: 2 }),
  Modal: vi.fn(({ children }: ViewProps) => children),
  ScrollView: vi.fn(({ children }: ViewProps) => createElement('section', null, children)),
  Pressable: vi.fn(({ children }: ViewProps) => children),
  Text: vi.fn(({ children }: ViewProps) => children),
}));

const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const t = DICTIONARIES.ru;
const b = t.blocks;
const midnight = Date.parse('2027-01-02T00:00:00+01:00');
const overnight = {
  status: 'confirmed' as const,
  awaitingApproval: false,
  paidAt: null,
  wishes: { mood: null, drink: null, note: null },
  start: '2027-01-01T23:30:00+01:00',
  end: '2027-01-02T00:30:00+01:00',
};

it('leaves a gap at midnight when the last visit has ended and the next has not started', () => {
  const before = { ...overnight, end: '2027-01-02T00:00:00+01:00' };
  const after = { ...overnight, start: '2027-01-02T00:00:00.001+01:00' };
  const active = (now: number) =>
    [before, after].map((visit) => calendarVisit(visit, t, now).current);
  expect(active(midnight - 1)).toEqual([true, false]);
  expect(active(midnight)).toEqual([false, false]);
  expect(active(midnight + 1)).toEqual([false, true]);
});

it('highlights all concurrent overnight visits independently of payment and approval on other cards', () => {
  const visits = Array.from({ length: 48 }, (_, i) => ({
    ...overnight,
    start: new Date(midnight - (i + 1) * 60000).toISOString(),
    end: new Date(midnight + (48 - i) * 60000).toISOString(),
  }));
  const cards = [
    { ...overnight, paidAt: overnight.start },
    ...visits,
    { ...overnight, awaitingApproval: true },
  ].map((visit) => calendarVisit(visit, t, midnight));
  expect(cards.filter((card) => card.current)).toHaveLength(48);
  expect(cards.map((card) => card.style.backgroundColor)).toEqual([
    colors.visitPaid,
    ...visits.map(() => colors.visitInk),
    colors.visitWaiting,
  ]);
  expect(visits.filter((visit) => calendarVisit(visit, t, midnight + 30 * 60000).current)).toEqual(
    visits.slice(0, 18),
  );
});

beforeEach(() => vi.clearAllMocks());

function warning(count: number) {
  const onBlock = vi.fn();
  const onBack = vi.fn();
  const html = render(
    createElement(
      View,
      { style: { width: 320 } },
      createElement(VisitsInTheWay, { t, count, onBlock, onBack }),
    ),
  );
  return { html, onBlock, onBack };
}

it('keeps the message and both actions scrollable and uncapped at 320 px and 200% text', () => {
  const { html } = warning(12345);
  const content = html.match(/<section>(.*?)<\/section>/s)?.[1];
  const [scroll] = vi.mocked(ScrollView).mock.calls[0]!;
  expect(scroll.scrollEnabled).not.toBe(false);
  expect(scroll.horizontal).not.toBe(true);
  for (const label of [
    b.visitsTitle,
    fill(b.visitsText, { count: '12345' }),
    b.blockAnyway,
    b.goBack,
  ]) {
    expect(content).toContain(label);
    const [props] = vi.mocked(Text).mock.calls.find(([p]) => p.children === label)!;
    expect(props.allowFontScaling).not.toBe(false);
    expect(props.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
    expect(props.numberOfLines ?? 0).toBe(0);
    const style = StyleSheet.flatten(props.style);
    expect(style?.height).toBeUndefined();
    expect(style?.maxHeight).toBeUndefined();
  }
});

it.each([0, 12345])('ignores a late confirmation after system back with count %i', (count) => {
  const { onBack, onBlock } = warning(count);
  const [modal] = vi.mocked(Modal).mock.calls[0]!;
  const [confirm] = vi
    .mocked(Pressable)
    .mock.calls.find(([p]) => p.accessibilityLabel === b.blockAnyway)!;
  modal.onRequestClose?.({} as never);
  confirm.onPress?.({} as never);
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(onBlock).not.toHaveBeenCalled();
});
