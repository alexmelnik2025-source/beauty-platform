import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { PhotoThumbnail, StaffPortfolio } from '../src/SalonPhotos';
import { pl } from '../src/locales/pl';

vi.mock('react-native', () => vi.importActual('react-native-web'));

const work = {
  id: 'one',
  url: '/v1/public/photos/one',
  caption: 'Fale',
  serviceName: 'Stylizacja',
};

function renderWorks(portfolio: (typeof work)[]) {
  return renderToStaticMarkup(
    createElement(StaffPortfolio, { staff: { displayName: 'Ola', portfolio }, t: pl.salon }),
  );
}

const broken = [' ', 'missing', '/', '//host/photo', '/bad path', 'https://host/photo'].map(
  (url, index) => ({ ...work, id: String(index), url }),
);

it('omits the heading and buttons for empty or entirely broken portfolios', () => {
  expect(renderWorks([])).toBe('');
  expect(renderWorks(broken)).toBe('');
});

it('counts only usable photos for screen readers', () => {
  expect(renderWorks([...broken, work])).toContain('aria-label="Ola, Fale, Stylizacja, 1/1"');
});

it('skips blank caption and service labels', () => {
  const html = renderWorks([
    work,
    { ...work, id: 'two', url: '/v1/public/photos/two', caption: '  ', serviceName: '\t' },
  ]);
  expect(html).toContain('aria-label="Ola, Fale, Stylizacja, 1/2"');
  expect(html).toContain('aria-label="Ola, 2/2"');
});

it('announces the salon and unavailable status for a broken address', () => {
  const html = renderToStaticMarkup(
    createElement(PhotoThumbnail, {
      size: 'salon',
      url: '//host/photo',
      label: 'Studio, 2/3',
      unavailable: pl.salon.photoUnavailable,
    }),
  );
  expect(html).toContain(`aria-label="Studio, 2/3, ${pl.salon.photoUnavailable}"`);
});

it('omits a broken decorative service thumbnail without fallback text', () => {
  expect(
    renderToStaticMarkup(createElement(PhotoThumbnail, { size: 'service', url: 'missing' })),
  ).toBe('');
});
