import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { openingRows, openStatus, serviceGroups } from '../src/salon';
import { SalonGallery } from '../src/screens/SalonScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/storage', () => ({ catalogLanguagesStore: {}, tokenStore: {} }));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('shows no gallery or service groups for a salon without photos, services or scheduled hours', () => {
  const salon = {
    name: 'Studio',
    photos: [],
    categories: [{ id: 'empty', name: 'Hair' }],
    services: [],
    openingHours: [],
    todayHours: { date: '2026-12-03', intervals: [] },
  };
  expect(renderToStaticMarkup(createElement(SalonGallery, { salon }))).toBe('');
  expect(serviceGroups(salon)).toEqual([]);
  expect(openingRows(salon, 'pl').map(({ weekday, hours }) => [weekday, hours])).toEqual(
    [1, 2, 3, 4, 5, 6, 7].map((day) => [day, null]),
  );
  expect(openStatus(salon, { date: '2026-12-03', weekday: 4, minute: 720 })).toEqual({
    kind: 'closed',
  });
});

it('shows the named photo when the salon has a gallery', () => {
  const salon = { name: 'Studio', photos: [{ id: 'front', url: '/v1/public/photos/front' }] };
  const markup = renderToStaticMarkup(createElement(SalonGallery, { salon }));
  expect(markup).toContain('aria-label="Studio"');
});
