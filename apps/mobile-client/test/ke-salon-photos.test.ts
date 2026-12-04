import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { StaffPortfolio } from '../src/SalonPhotos';
import { pl } from '../src/locales/pl';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('omits empty and legacy portfolios', () => {
  for (const portfolio of [undefined, []]) {
    expect(
      renderToStaticMarkup(
        createElement(StaffPortfolio, { staff: { displayName: 'Ola', portfolio }, t: pl.salon }),
      ),
    ).toBe('');
  }
});

it('names the work, service, specialist and position before loading thumbnails', () => {
  const portfolio = [
    { id: 'one', url: '/v1/public/photos/one', caption: 'Fale', serviceName: 'Stylizacja' },
  ];
  const html = renderToStaticMarkup(
    createElement(StaffPortfolio, { staff: { displayName: 'Ola', portfolio }, t: pl.salon }),
  );
  expect(html).toContain('aria-label="Ola, Fale, Stylizacja, 1/1"');
  expect(html).not.toContain(portfolio[0]!.url);
});
