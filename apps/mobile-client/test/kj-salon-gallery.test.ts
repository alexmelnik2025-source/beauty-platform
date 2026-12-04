import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { SalonGallery } from '../src/screens/SalonScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/storage', () => ({ catalogLanguagesStore: {}, tokenStore: {} }));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('distinguishes gallery images by position after the named cover', () => {
  const photos = ['cover', 'room', 'chairs'].map((id) => ({ id, url: '/v1/public/photos/' + id }));
  const html = renderToStaticMarkup(
    createElement(SalonGallery, { salon: { name: 'Studio', photos } }),
  );
  for (const label of ['Studio', 'Studio, 2/3', 'Studio, 3/3'])
    expect(html).toContain(`aria-label="${label}"`);
});
