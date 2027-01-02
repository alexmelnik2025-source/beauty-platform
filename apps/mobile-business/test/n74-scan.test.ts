import { describe, expect, it } from 'vitest';
import { byCode, createScanGate, scannedDelivery, settleCount } from '../src/scan';

describe('N74 scanning', () => {
  it('counts one piece while the code stays in the picture', () => {
    let time = 0;
    const gate = createScanGate(() => time);
    expect(gate('A')).toBe(true);
    for (time = 100; time < 5000; time += 100) expect(gate('A')).toBe(false);
    time += 1500;
    expect(gate('A')).toBe(true);
    time += 50;
    expect(gate('B')).toBe(true);
  });

  it('knows a UPC code read with a zero in front and keeps own codes literal', () => {
    const upc = { id: 'upc', barcode: '720171984953' };
    const own = { id: 'own', barcode: 'A-17' };
    expect(byCode([own, upc, { id: 'none', barcode: null }], '0720171984953')).toBe(upc);
    expect(byCode([own, upc], 'A-17')).toBe(own);
    expect(byCode([own, upc], '5901234123457')).toBeUndefined();
  });

  it('receives only what was scanned and shows a product of another supplier', () => {
    const empty = { supplier: 'A', pieces: {} };
    const first = scannedDelivery(empty, { id: 'x', supplier: 'a' });
    expect(first).toEqual({ supplier: 'A', pieces: { x: '1' }, scanned: true });
    const second = scannedDelivery(first, { id: 'x', supplier: 'a' });
    expect(second.pieces).toEqual({ x: '2' });
    expect(scannedDelivery(second, { id: 'y', supplier: 'B' })).toEqual({
      supplier: '',
      pieces: { x: '2', y: '1' },
      scanned: true,
    });
  });
});

describe('N74 a sale during the count', () => {
  const at = '2027-01-02T10:00:00.000Z';
  const entry = { value: '33', before: 33, at };
  const row = (kind: string, change: number, quantityAfter: number, when: string) => ({
    kind,
    change,
    quantityAfter,
    at: when,
  });
  const early = row('sale', -2, 33, '2027-01-02T09:00:00.000Z');
  const sold = row('sale', -1, 32, '2027-01-02T10:05:00.000Z');

  it('takes the sold piece off the count once', () => {
    const next = settleCount(entry, 32, [sold, early])!;
    expect(next).toEqual({ value: '32', before: 32, at: sold.at, during: -1 });
    const delivery = row('delivery', 6, 38, '2027-01-02T10:09:00.000Z');
    expect(settleCount(next, 38, [delivery, sold, early])).toMatchObject({
      value: '38',
      during: 5,
    });
  });

  it('a change from before the count is not taken off again', () => {
    expect(settleCount({ ...entry, value: '31', before: 35 }, 33, [early])).toMatchObject({
      value: '31',
      before: 33,
      during: 0,
    });
  });

  it('asks to count again when it cannot be sure', () => {
    expect(settleCount(entry, 31, [sold, early])).toBeNull();
    expect(settleCount(entry, 32, [])).toBeNull();
    expect(settleCount({ value: '33', before: 33 }, 32, [sold])).toBeNull();
    expect(settleCount({ ...entry, before: null }, 32, [sold])).toBeNull();
    expect(settleCount({ ...entry, value: '0' }, 32, [sold])).toBeNull();
    const byHand = row('correction', -1, 32, sold.at);
    expect(settleCount(entry, 32, [byHand])).toBeNull();
    expect(
      settleCount(
        entry,
        32,
        Array.from({ length: 100 }, () => sold),
      ),
    ).toBeNull();
  });
});
