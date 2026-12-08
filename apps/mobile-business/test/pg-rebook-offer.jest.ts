import { expect, it, jest } from '@jest/globals';
import { ApiError } from '../src/api';
import { pl } from '../src/locales/pl';
import { offerError, offerState } from '../src/screens/RebookOfferSection';

jest.mock('react-native', () => ({}));
jest.mock('../src/ui', () => ({}));

it('only offers to send an eligible, unsent proposal', () => {
  expect(offerState(null)).toBe('hidden');
  for (const enabled of [true, false]) {
    for (const available of [true, false]) {
      expect(offerState({ enabled, available, sentAt: null })).toBe(
        enabled && available ? 'available' : 'hidden',
      );
      expect(offerState({ enabled, available, sentAt: '2026-12-08T11:00:00Z' })).toBe('sent');
    }
  }
});

it.each([
  ['FEATURE_OFF', pl.visit.rebookOffer.featureOff],
  ['NOT_A_NO_SHOW', pl.visit.rebookOffer.unavailable],
  ['ALREADY_SENT', pl.visit.rebookOffer.sent],
])('explains the %s conflict at the send action', (code, message) => {
  expect(offerError(new ApiError(409, 'Conflict', code), pl)).toBe(message);
});
