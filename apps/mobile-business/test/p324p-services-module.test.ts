import { expect, it, vi } from 'vitest';
import {
  bookingProblem,
  copyForm,
  durationText,
  editServiceForm,
  movedOrder,
  newService,
  priceList,
  saveOrder,
  serviceChange,
  serviceCopy,
  staffChange,
  visibleServiceGroups,
  type Service,
} from '../src/services';

const cut = {
  id: 'cut',
  name: 'Strzyżenie',
  categoryId: null,
  sortOrder: 1,
  active: true,
  durationMinutes: 45,
  priceGrosze: 9000,
  bufferMinutes: 0,
  staffIds: ['m'],
  description: null,
  color: null,
  wishPhotos: false,
  version: 1,
} as Service;

it('keeps namesakes in server order on ties and moves only the selected ID', () => {
  const rows = [{ ...cut, id: 'last', sortOrder: 2 }, { ...cut, id: 'second', active: false }, cut];
  const groups = priceList(rows, []);
  const visible = visibleServiceGroups(groups, ' STRZY ', true, []);
  expect(visible[0]?.rows.map(({ service, index }) => [service.id, index])).toEqual([
    ['cut', 1],
    ['last', 2],
  ]);
  expect(movedOrder(groups, 'cut', -1)).toEqual(['cut', 'second', 'last']);
  expect(groups[0]?.services.map((s) => s.id)).toEqual(['second', 'cut', 'last']);
  expect(rows.map((s) => s.id)).toEqual(['last', 'second', 'cut']);
});

it('keeps the original position of a match after a row without a name', () => {
  const unnamed = { ...cut, id: 'unknown', name: null } as unknown as Service;
  const groups = priceList([unnamed, cut], []);
  expect(visibleServiceGroups(groups, 'strzy', false, [])[0]?.rows).toEqual([
    { service: cut, index: 1 },
  ]);
  expect(editServiceForm(unnamed).name).toBe('');
  expect(copyForm(unnamed, '{name} (kopia)').name).toBe('');
});

it('handles missing performers without submitting a removal on edit', () => {
  const partial = { ...cut, staffIds: null } as unknown as Service;
  expect(bookingProblem(partial)).toBe('nobody');
  const form = editServiceForm(partial);
  expect(form.staffIds).toEqual([]);
  expect(staffChange(partial, form.staffIds)).toBeNull();
  expect(serviceCopy(partial, form)).toMatchObject({ ok: true, service: { staffIds: [] } });
});

it.each([
  [0, '0 min'],
  [1_000_005, '16666 h 45 min'],
] as const)('displays %i minutes but rejects it on create, edit and copy', (minutes, label) => {
  const row = { ...cut, durationMinutes: minutes };
  const form = editServiceForm(row);
  expect(durationText(minutes, { h: 'h', min: 'min' })).toBe(label);
  expect(form.duration).toBe(String(minutes));
  const error = { ok: false, problem: 'duration' };
  expect(newService(form)).toEqual(error);
  expect(serviceChange(row, form)).toEqual(error);
  expect(serviceCopy(row, copyForm(row, '{name}'))).toEqual(error);
});

it('stops queued moves when a duplicate ID masks a missing service after a lost response', async () => {
  let order = ['b', 'a'];
  const lost = new TypeError('offline');
  const write = vi.fn(async () => {
    throw lost;
  });
  const result = saveOrder(
    () => order,
    write,
    async () => ['a', 'a'],
    (rows) => rows,
  );
  order = ['a', 'b'];
  await expect(result).rejects.toBe(lost);
  expect(write).toHaveBeenCalledTimes(1);
});
