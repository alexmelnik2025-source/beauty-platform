import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactElement } from 'react';
import { ClientApi, type ClientWaitlistEntry } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { WaitlistOfferCard } from '../src/screens/WaitlistOfferCard';

jest.mock('react-native', () => ({ Text: 'span', View: 'div' }));
const mockActions = new Map<string, () => void>();
jest.mock('../src/ui', () => ({
  colors: {},
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => {
    mockActions.set(label, onPress);
    return label;
  },
}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup: (node: ReactElement) => string;
}>('react-dom/server');

it('checks the deadline again on tap, even before the next timer tick', () => {
  jest.useFakeTimers().setSystemTime(new Date('2027-01-15T08:14:59.900Z'));
  try {
    const api = new ClientApi('', { get: async () => null, set: async () => {} });
    const send = jest.spyOn(api, 'respondToOffer');
    const card = createElement(WaitlistOfferCard, {
      entry: {
        id: 'slot',
        salon: { timezone: 'Europe/Warsaw' },
        offer: {
          date: '2027-01-15',
          time: '12:00',
          expiresAt: '2027-01-15T08:15:00Z',
          needsPhone: false,
        },
      } as ClientWaitlistEntry,
      api,
      t: DICTIONARIES.ru,
      locale: 'ru',
      onResult: jest.fn(),
      onSessionEnded: jest.fn(),
    });
    expect(renderToStaticMarkup(card)).toContain('На подтверждение: 1 мин');
    jest.advanceTimersByTime(100);
    mockActions.get('Подтвердить')!();
    mockActions.get('Отказаться')!();
    expect(send).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(card)).toBe('');
  } finally {
    mockActions.clear();
    jest.useRealTimers();
  }
});
