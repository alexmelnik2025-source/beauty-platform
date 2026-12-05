import { createElement, type ReactElement } from 'react';
import { expect, it, vi } from 'vitest';
import { Chosen } from '../src/screens/NewVisitScreen';
import { pl } from '../src/locales/pl';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(element: ReactElement): string;
}>('react-dom/server');

it.each([pl.newVisit.service, pl.newVisit.staff])(
  'names the field changed by the %s action',
  (field) => {
    const change = pl.newVisit.change;
    const html = renderToStaticMarkup(
      createElement(Chosen, { label: 'Anna', field, change, onChange() {} }),
    );
    expect(html).toContain(`aria-label="${change}: ${field}"`);
    expect(html).toContain(`>${change}</`);
  },
);
