import { expect, it, vi } from 'vitest';
import type { CatalogProduct } from '../src/api';
import { createCatalogCardLoader } from '../src/screens/ProductListSection';

vi.mock('react-native', () => vi.importActual('react-native-web'));

const card: CatalogProduct = {
  id: 'one',
  name: 'Wax',
  brand: null,
  category: 'styling',
  ean: null,
  description: null,
  photoId: 'photo',
  sellers: 1,
  editable: true,
  offeredHere: 'product',
};

it('shares a pending catalog card and reuses it when a filtered row remounts', async () => {
  let resolve!: (value: CatalogProduct) => void;
  const fetchCard = vi.fn(
    () =>
      new Promise<CatalogProduct>((done) => {
        resolve = done;
      }),
  );
  const read = createCatalogCardLoader(fetchCard);
  const first = read(card.id);
  const second = read(card.id);
  resolve(card);
  await expect(Promise.all([first, second])).resolves.toEqual([card, card]);
  await expect(read(card.id)).resolves.toBe(card);
  expect(fetchCard.mock.calls).toHaveLength(1);
});

it('retries only the failed card, preserving other completed reads', async () => {
  const offline = new Error('offline');
  const fetchCard = vi.fn(async (id: string) => ({ ...card, id }));
  const read = createCatalogCardLoader(fetchCard);
  await read('one');
  fetchCard.mockRejectedValueOnce(offline);
  await expect(read('two')).rejects.toBe(offline);
  await expect(read('two')).resolves.toMatchObject({ id: 'two' });
  await expect(read('one')).resolves.toMatchObject({ id: 'one' });
  expect(fetchCard.mock.calls).toEqual([['one'], ['two'], ['two']]);
});
