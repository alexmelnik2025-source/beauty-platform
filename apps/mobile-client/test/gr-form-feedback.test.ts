import { createElement as h, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { FieldGroup } from '../src/FormFeedback';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('links each invalid group to its own alert and omits the association for a valid group', () => {
  const group = (error?: string) => h(FieldGroup, { error, children: 'field' });
  const markup = render(h('main', null, group('First'), group('Second'), group()));
  const ids = Array.from(markup.matchAll(/aria-describedby="([^"]+)"/g), (match) => match[1]!);
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);
  for (const id of ids) expect(markup).toContain('id="' + id + '"');
  expect(markup.match(/role="alert"/g)).toHaveLength(2);
});
