import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { LoyaltyTiers } from '../src/api';
import { tierExample, tierLine, tierRows, tiersToSave, timesText } from '../src/tiers';
import { tierWords } from '../src/tierWords';
import { TierTimes } from '../src/screens/TierTimes';

/** N26: a tier may give ×1 to ×3 bonuses. */
vi.mock('react-native', async () => await vi.importActual<object>('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const tiers = (bonusTenths?: number): LoyaltyTiers => ({
  basis: 'visits',
  periodDays: 365,
  tiers: [{ id: 'a', name: 'Złoto', threshold: 8, discountPercent: 5, bonusTenths }],
});

it('reads the multiplier, keeps it while another field is edited, and sends it', () => {
  const [row] = tierRows(tiers(15));
  expect(row!.bonusTenths).toBe(15);
  expect(tiersToSave('visits', '365', [{ ...row!, name: 'VIP' }])).toMatchObject({
    ok: true,
    save: { tiers: [{ name: 'VIP', bonusTenths: 15 }] },
  });
});
it('says nothing about it when the server did not, so that the server keeps its own', () => {
  const saved = tiersToSave('visits', '365', tierRows(tiers()));
  expect(saved.ok && saved.save.tiers[0]).toEqual({
    name: 'Złoto',
    threshold: 8,
    discountPercent: 5,
  });
});
it('counts the example as the server counts a visit: 220 zł, −5%, 5% back, ×1,5', () => {
  expect(tierExample(22_000, 5, 5, 15)).toEqual({
    pays: 20_900,
    earns: 1_567,
    cost: 2_667,
    percent: 12,
  });
  expect(tierExample(22_000, 0, 5, 10)).toEqual({
    pays: 22_000,
    earns: 1_100,
    cost: 1_100,
    percent: 5,
  });
});
it('names what the client’s tier gives', () => {
  const tier = (current: object) => ({ tier: { current } }) as never;
  expect(tierLine(tier({ name: 'VIP', discountPercent: 10, bonusTenths: 20 }))).toBe(
    'VIP · ×2 · −10%',
  );
  expect(tierLine(tier({ name: 'Srebro', discountPercent: 0, bonusTenths: 10 }))).toBe('Srebro');
  expect(tierLine(tier({ name: 'Srebro', discountPercent: 3 }))).toBe('Srebro · −3%');
  expect(tierLine({ tier: null })).toBeNull();
});
it('offers the usual ones, and the rest step by step within ×1 and ×3', () => {
  const html = (value: number) =>
    renderToStaticMarkup(
      createElement(TierTimes, {
        value,
        locale: 'pl',
        tier: 'Złoto',
        disabled: false,
        onChange: vi.fn(),
      }),
    );
  const w = tierWords.pl;
  expect(html(15)).toMatch(
    /aria-label="×1,5, Złoto"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="×1,5, Złoto"/,
  );
  expect(html(15)).not.toContain(`aria-label="${w.less}, Złoto"`);
  const top = html(30);
  expect(top).toContain(timesText(30));
  expect(top).toMatch(new RegExp(`<button[^>]*(disabled[^>]*${w.more}|${w.more}[^>]*disabled)`));
  expect(html(13)).toContain('×1,3');
});
