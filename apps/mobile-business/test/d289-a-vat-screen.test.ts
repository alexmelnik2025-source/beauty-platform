import { expect, it, vi } from 'vitest';
import type { VatSettings } from '../src/api';
import { remainingVatEdits } from '../src/screens/VatSettingsScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/screens/HistoryScreen', () => ({}));
vi.mock('../src/screens/ProductSalesSection', () => ({}));
vi.mock('../src/screens/DayNetSummary', () => ({}));

const settings: VatSettings = {
  configured: true,
  vatPayer: true,
  serviceVatPercent: 7.5,
  productVatPercent: 0,
  serviceCommissionBase: 'net',
  productCommissionBase: 'gross',
  firstDay: false,
};

it('drops confirmed choices and equivalent percentages without mutating the draft', () => {
  const draft = Object.freeze({
    vatPayer: true,
    serviceVatPercent: '7,5',
    productVatPercent: '0.0',
    serviceCommissionBase: 'net',
    productCommissionBase: 'net',
  } as const);
  expect(remainingVatEdits(settings, draft)).toEqual({ productCommissionBase: 'net' });
});

it('preserves pending choices, cleared rates and invalid input for correction', () => {
  const draft = { vatPayer: false, serviceVatPercent: '', productVatPercent: '100,01' };
  expect(remainingVatEdits(settings, draft)).toEqual(draft);
});
