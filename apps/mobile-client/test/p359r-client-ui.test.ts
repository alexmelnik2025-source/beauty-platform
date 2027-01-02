import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { Chip, LoadingCards } from '../src/ui';

vi.mock('react-native', () => vi.importActual('react-native-web'));

it('distinguishes identical time labels by specialist and keeps selection on the right name', () => {
  const slot = (name: string, pressed: boolean) =>
    h(Chip, {
      label: '09:00',
      a11yLabel: name + ', 09:00',
      pressed,
      disabled: !pressed,
      onPress: vi.fn(),
    });
  const html = renderToStaticMarkup(h('div', null, slot('Ola', false), slot('Ewa', true)));
  expect(html.match(/>09:00</g)).toHaveLength(2);
  const buttons = html.match(/<[^>]+role="button"[^>]*>/g);
  expect(buttons).toHaveLength(2);
  expect(buttons?.[0]).toContain('aria-label="Ola, 09:00"');
  expect(buttons?.[0]).toContain('aria-disabled="true"');
  expect(buttons?.[0]).toContain('aria-pressed="false"');
  expect(buttons?.[1]).toContain('aria-label="Ewa, 09:00"');
  expect(buttons?.[1]).toContain('aria-pressed="true"');
});

it('exposes one named progress bar for the entire set of loading cards on web', () => {
  const html = renderToStaticMarkup(h(LoadingCards, { label: 'Wolne terminy' }));
  expect(html.match(/role="progressbar"/g)).toHaveLength(1);
  expect(html.match(/aria-label="[^"]*"/g)).toEqual(['aria-label="Wolne terminy"']);
  expect(html).toContain('aria-busy="true"');
});
