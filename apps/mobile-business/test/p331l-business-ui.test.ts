import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { Button, Disclosure, NewVisitButton } from '../src/ui';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('keeps the decorative plus inside the fixed action button at 200% text size', () => {
  const button = NewVisitButton({ label: DICTIONARIES.pl.day.actions, onPress: vi.fn() });
  const plus = button.props.children.props;
  expect(plus['aria-hidden']).toBe(true);
  const scale = plus.allowFontScaling === false ? 1 : 2;
  expect(plus.style.lineHeight * scale).toBeLessThanOrEqual(button.props.style.height);
});

it.each(LOCALES)('names the action and disclosure without reading symbols (%s)', (locale) => {
  const label = DICTIONARIES[locale].day.actions;
  const action = render(createElement(NewVisitButton, { label, onPress: vi.fn() }));
  expect(action).toContain(`aria-label="${label}"`);
  const disclosure = render(createElement(Disclosure, { label, children: null }));
  expect(disclosure).toContain(`aria-label="${label}"`);
  expect(disclosure).toContain('aria-expanded="false"');
});

it('announces the busy button by name without a second unnamed progress bar', () => {
  const a11yLabel = DICTIONARIES.en.day.actions;
  const html = render(
    createElement(Button, { label: '›', a11yLabel, busy: true, onPress: vi.fn() }),
  );
  expect(html).toContain(`aria-label="${a11yLabel}"`);
  expect(html).toContain('aria-busy="true"');
  expect(html.match(/<[^>]*role="progressbar"[^>]*>/)?.[0]).toContain('aria-hidden="true"');
});
