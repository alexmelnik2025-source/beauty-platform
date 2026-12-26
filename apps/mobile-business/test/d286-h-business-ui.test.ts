import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { DeliverySupplierPicker } from '../src/screens/DeliverySupplierPicker';
import { LoadingCards, Pressable } from '../src/ui';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('exposes the closed supplier picker before a delivery is filtered', () => {
  const html = render(
    createElement(DeliverySupplierPicker, {
      t: DICTIONARIES.pl,
      suppliers: ['Salon'],
      value: '',
      disabled: false,
      onChange: vi.fn(),
    }),
  );
  expect(html).toContain('aria-expanded="false"');
});

it.each([true, false])('exposes checked and unchecked options on the web (%s)', (checked) => {
  for (const accessibilityRole of ['checkbox', 'radio'] as const) {
    const html = render(
      createElement(Pressable, { accessibilityRole, accessibilityState: { checked } }),
    );
    expect(html).toContain(`aria-checked="${checked}"`);
  }
});

it.each([true, false])('exposes the selected discount unit as a toggle button (%s)', (selected) => {
  const html = render(
    createElement(Pressable, { accessibilityRole: 'button', accessibilityState: { selected } }),
  );
  expect(html).toContain(`aria-pressed="${selected}"`);
});

it('exposes an in-flight reminder action', () => {
  const html = render(
    createElement(Pressable, {
      accessibilityRole: 'button',
      disabled: true,
      accessibilityState: { busy: true },
    }),
  );
  expect(html).toContain('aria-busy="true"');
});

it('marks the calendar placeholders as busy while visits load', () => {
  const html = render(createElement(LoadingCards, { label: DICTIONARIES.pl.loading }));
  expect(html).toContain('role="progressbar"');
  expect(html).toContain('aria-busy="true"');
});
