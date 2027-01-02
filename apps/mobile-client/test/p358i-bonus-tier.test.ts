import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ClientApi, type ClientLoyaltyCard } from '../src/api';
import { bonusMoney } from '../src/bonus';
import { DICTIONARIES } from '../src/i18n';
import { TierBadge } from '../src/TierBadge';
import { saveSummaryPreference } from '../src/visitSummaryPreference';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each([
  [-0, '£0.00'],
  [9_999_999_999.995, '+£10,000,000,000.00'],
  [-9_999_999_999.995, '-£10,000,000,000.00'],
  [90_071_992_547_410, '—'],
  [-90_071_992_547_410, '—'],
] as const)('formats signed GBP bonuses of %s in major units', (amount, expected) => {
  expect(bonusMoney(amount, 'en', true, 'GBP')).toBe(expected);
});

it('does not mark a custom tier as the highest when the next field is missing', () => {
  const tier = {
    basis: 'visits' as const,
    periodDays: 90,
    value: 4,
    current: { name: '  Aurora  ', discountPercent: 5 },
  };
  const t = DICTIONARIES.pl;
  const incomplete = tier as ClientLoyaltyCard['tier'];
  expect(renderToStaticMarkup(createElement(TierBadge, { t, tier: incomplete }))).toBe('');
  const next = { name: 'Zenith', threshold: 5, missing: 1 };
  const badge = renderToStaticMarkup(createElement(TierBadge, { t, tier: { ...tier, next } }));
  expect(badge).toContain('aria-label="Twój poziom: Aurora"');
  expect(badge).toContain('>Aurora<');
});

it('rolls back after a failed session read and saves once storage recovers', async () => {
  const failure = new Error('Storage unavailable');
  const get = vi
    .fn<() => Promise<string | null>>()
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce('session');
  const request = vi.fn<typeof fetch>();
  const api = new ClientApi('', { get, set: vi.fn() }, request);
  const update = vi.fn();
  const enable = () => saveSummaryPreference(api, false, true, update);

  await expect(api.restore()).rejects.toBe(failure);
  await expect(enable()).rejects.toMatchObject({ status: 401 });
  expect(update.mock.calls).toEqual([[true], [false]]);
  expect(request).not.toHaveBeenCalled();

  request
    .mockResolvedValueOnce(Response.json({ locale: 'pl', receiveVisitSummary: false }))
    .mockResolvedValueOnce(Response.json({ receiveVisitSummary: true }));
  await api.restore();
  await enable();
  expect(request.mock.calls[1]?.[1]).toMatchObject({
    method: 'PATCH',
    body: JSON.stringify({ receiveVisitSummary: true }),
  });
  expect(update.mock.calls).toEqual([[true], [false], [true]]);
});
