import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { PhotoThumbnail, StaffPortfolio } from '../src/SalonPhotos';
import { pl } from '../src/locales/pl';

vi.mock('react-native', () => vi.importActual('react-native-web'));

function renderPortfolio(portfolio: unknown) {
  return renderToStaticMarkup(
    createElement(StaffPortfolio, {
      staff: { displayName: 'Ola', portfolio } as ComponentProps<typeof StaffPortfolio>['staff'],
      t: pl.salon,
    }),
  );
}

const work = { id: 'one', url: '/photos/one', caption: 'Fale', serviceName: 'Stylizacja' };

it('omits a malformed portfolio instead of calling map on a string', () => {
  expect(renderPortfolio('missing')).toBe('');
});

it('keeps valid works and counts only usable photos for screen readers', () => {
  const html = renderPortfolio([
    null,
    work,
    { id: 'two' },
    { id: 'three', url: '  ' },
    { id: 'four', url: '/photos/four' },
  ]);
  expect(html).toContain('aria-label="Ola, Fale, Stylizacja, 1/2"');
  expect(html).toContain('aria-label="Ola, 2/2"');
});

it('keeps the photo when its caption or service name is malformed', () => {
  const html = renderPortfolio([{ ...work, caption: {}, serviceName: {} }]);
  expect(html).toContain('aria-label="Ola, 1/1"');
});

it.each([undefined, null, '  '])('announces an unavailable salon photo for URL %j', (url) => {
  const html = renderToStaticMarkup(
    createElement(PhotoThumbnail, {
      size: 'salon',
      url: url as string,
      label: 'Studio',
      unavailable: pl.salon.photoUnavailable,
      width: 320,
    }),
  );
  expect(html).toContain(`aria-label="Studio, ${pl.salon.photoUnavailable}"`);
  expect(html).toContain('width:320px');
});
