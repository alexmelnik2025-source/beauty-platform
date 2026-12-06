import { expect, it, vi } from 'vitest';
import { createDraftStore } from '../src/formDrafts';

// formDrafts reads Platform from React Native; these tests only need the pure helpers.
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

it('notifies only subscribers whose field changed, including after a delayed save', () => {
  const store = createDraftStore();
  const name = vi.fn();
  const price = vi.fn();
  const voucher = vi.fn();
  const unsubscribe = store.subscribe('service.name', name);
  store.subscribe('service.price', price);
  store.subscribe('voucher.code', voucher);
  store.set('service.name', '', 'Cut');
  const submitted = store.get('service.name');
  store.set('service.name', '', 'Wash');
  store.reset('service.name', submitted);
  expect(store.get('service.name')?.value).toBe('Wash');
  store.set('service.price', '', '50');
  store.reset('service.price', store.get('service.price'));
  expect(store.get('service.price')).toBeUndefined();
  store.clear('service.', store.snapshot());
  expect(name).toHaveBeenCalledTimes(3);
  expect(price).toHaveBeenCalledTimes(2);
  expect(voucher).not.toHaveBeenCalled();
  unsubscribe();
  store.set('service.name', '', 'Cut');
  expect(name).toHaveBeenCalledTimes(3);
});

it('a late form save only clears fields that still have their submitted version', () => {
  const store = createDraftStore();
  store.set('visit.name', '', 'Anna');
  store.set('visit.phone', '', '123');
  const submitted = store.snapshot();
  store.set('visit.name', '', 'Anna');
  store.set('visit.note', '', 'New edit');
  store.clear('visit.', submitted);
  expect(store.get('visit.phone')).toBeUndefined();
  expect(store.get('visit.name')?.value).toBe('Anna');
  expect(store.get('visit.note')?.value).toBe('New edit');
});
