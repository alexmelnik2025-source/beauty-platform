import { describe, expect, it } from 'vitest';
import type { ServiceCategoryList, StaffPrices } from '../src/api';
import {
  categoryChoices,
  copiedRates,
  copyForm,
  durationText,
  editServiceForm,
  movedCategoryOrder,
  priceList,
  ratesChange,
  ratesForm,
  serviceChange,
  serviceCopy,
  type Service,
} from '../src/services';

const service = (id: string, sortOrder?: number, categoryId: string | null = null) =>
  ({
    id,
    name: id,
    categoryId,
    sortOrder,
    active: true,
    staffIds: ['m'],
    bufferMinutes: 0,
    priceGrosze: 0,
    durationMinutes: 45,
  }) as Service;

describe('partial salon price list', () => {
  it('orders known positions across a missing one and keeps ties stable', () => {
    const rows = [service('b', 2), service('x'), service('a', 0), service('c', 2)];
    expect(priceList(rows, [])[0]?.services.map((s) => s.id)).toEqual(['a', 'b', 'c', 'x']);
  });

  it('keeps empty categories in the picker and in their slots when moving visible groups', () => {
    const categories = [
      { id: 'z', name: 'Z', sortOrder: 2 },
      { id: 'a', name: 'A' },
      { id: 'empty', name: 'Empty', sortOrder: 1 },
      { id: 'b', name: 'B', sortOrder: 0 },
    ] as ServiceCategoryList;
    const groups = priceList(
      ['z', 'a', 'b'].map((id) => service(id, 0, id)),
      categories,
    );
    expect(categoryChoices(categories).map((c) => c.id)).toEqual(['b', 'empty', 'z', 'a']);
    expect(groups.map((g) => g.id)).toEqual(['b', 'z', 'a']);
    expect(movedCategoryOrder(categories, groups, 'b', 1)).toEqual(['z', 'empty', 'b', 'a']);
  });

  it.each([null, undefined])(
    'leaves missing values (%s) blank and blocks accidental free services',
    (missing) => {
      const row = {
        ...service('s'),
        priceGrosze: missing,
        durationMinutes: missing,
      } as unknown as Service;
      const edit = editServiceForm(row);
      const copy = copyForm(row, '{name}');
      expect.soft(edit).toMatchObject({ price: '', duration: '' });
      expect.soft(copy).toMatchObject({ price: '', duration: '' });
      expect.soft(durationText(row.durationMinutes, { h: 'h', min: 'min' })).toBe('');
      expect
        .soft(serviceChange(row, { ...edit, duration: '45' }))
        .toEqual({ ok: false, problem: 'price' });
      expect(serviceCopy(row, { ...copy, price: '0' })).toEqual({ ok: false, problem: 'duration' });
      expect(editServiceForm(service('free')).price).toBe('0');
    },
  );

  it.each(['prices', 'durations'])('preserves the other staff rates without %s', (key) => {
    const rates = {
      prices: [{ serviceId: 's', staffId: 'm', priceGrosze: 100 }],
      durations: [{ serviceId: 's', staffId: 'm', durationMinutes: 30 }],
      [key]: undefined,
    } as StaffPrices;
    const form = ratesForm(rates, 's');
    expect(form.m).toEqual({
      price: key === 'prices' ? '' : '1',
      duration: key === 'durations' ? '' : '30',
    });
    expect(ratesChange(rates, service('s'), form, ['m'])).toEqual({
      ok: true,
      prices: null,
      durations: null,
    });
    expect(copiedRates(rates, 's', ['m'])).toEqual({
      prices: key === 'prices' ? [] : [{ staffId: 'm', priceGrosze: 100 }],
      durations: key === 'durations' ? [] : [{ staffId: 'm', durationMinutes: 30 }],
    });
  });
});

it('does not turn blank staff rates into free overrides or send empty replacements', () => {
  const rates = {
    prices: [{ serviceId: 's', staffId: 'm', priceGrosze: null }],
    durations: [{ serviceId: 's', staffId: 'm' }],
  } as unknown as StaffPrices;
  const form = ratesForm(rates, 's');
  expect.soft(form.m?.price ?? '').toBe('');
  expect.soft(form.m?.duration ?? '').toBe('');
  expect.soft(copiedRates(rates, 's', ['m'])).toEqual({ prices: [], durations: [] });
  expect(ratesChange(rates, service('s'), form, ['m'])).toEqual({
    ok: true,
    prices: null,
    durations: null,
  });
});
