import { expect, it, vi } from 'vitest';
import { csvTools } from '../src/screens/csvTools';
import { shareCsv } from '../src/share';
import { parseCash } from '../src/tillClose';

const share = vi.hoisted(() => vi.fn());
vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, Share: { share } }));

it('reads grouped amounts pasted from a currency display with either decimal separator', () => {
  expect(parseCash('  1\u202f234.07  ')).toBe(123407);
  expect(parseCash('1\u00a0234,7')).toBe(123470);
});

it.each(['12\n34', '1\t234', '1 23', '123,4 5', '12 345 67'])(
  'rejects misplaced separators in %j instead of joining digits',
  (amount) => expect(parseCash(amount)).toBeNull(),
);

it('distinguishes an aborted CSV share sheet from a system error', async () => {
  const csv = { fileName: 'till.csv', csv: 'Data;Kwota\r\n2026-12-01;0,01' };
  const tools = csvTools();
  share.mockRejectedValueOnce({ name: 'AbortError' });
  await expect(shareCsv(csv, tools)).resolves.toBe('cancelled');
  share.mockRejectedValueOnce(new Error('Share unavailable'));
  await expect(shareCsv(csv, tools)).resolves.toBe('failed');
});
