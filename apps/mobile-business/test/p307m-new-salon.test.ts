import { act, createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi, type LocationCountry, type PortfolioPhotos } from '../src/api';
import { recoveredOrganization } from '../src/newSalon';
import { workOutcome } from '../src/salonPhotos';
import { useSalonCountries } from '../src/useSalonCountries';
import { warsaw } from './salonCountries';

const owner = { id: 'new', name: 'Studio', role: 'owner' };
const recover = (rows: unknown) =>
  recoveredOrganization({ name: owner.name, previousIds: [] }, rows as (typeof owner)[]);

it('does not repeat creation when the new membership lacks a role', () => {
  expect(recover([{ id: owner.id, name: owner.name }])).toBe('ambiguous');
});

it('does not recover a company without a usable ID', () => {
  expect(recover([{ ...owner, id: ' ' }])).toBe('ambiguous');
});

it('counts repeated memberships once but rejects conflicting names for one ID', () => {
  expect(recover([owner, { ...owner }])).toEqual(owner);
  expect(recover([owner, { ...owner, name: 'Other' }])).toBe('ambiguous');
});

const work = { id: 'new', url: '/photo', caption: 'Style', serviceName: 'Cut' };
const outcome = (rows: unknown) =>
  workOutcome([], rows as PortfolioPhotos, work.caption, work.serviceName, true);

it('does not replay an upload when the caption is missing', () => {
  expect(outcome([{ id: work.id, serviceName: work.serviceName }])).toBe('unknown');
});

it('does not confirm an upload without an ID', () => {
  expect(outcome([{ ...work, id: '' }])).toBe('unknown');
});

it('counts a repeated photo once and rejects conflicting captions for the same ID', () => {
  expect(outcome([work, { ...work }])).toBe('saved');
  expect(outcome([work, { ...work, caption: 'Other' }])).toBe('unknown');
});

it.each([
  { reason: 'incomplete data', rows: [warsaw, { country: 'CZ' } as LocationCountry] },
  { reason: 'invalid postal pattern', rows: [{ ...warsaw, postalCodePattern: '[' }] },
  { reason: 'conflicting currencies', rows: [warsaw, { ...warsaw, currency: 'EUR' }] },
])('offers a retry for $reason and lists each country once on reload', async ({ rows }) => {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  vi.spyOn(api, 'locationCountries')
    .mockResolvedValueOnce(rows)
    .mockResolvedValueOnce([warsaw, { ...warsaw }]);
  let state!: ReturnType<typeof useSalonCountries>;
  function Probe() {
    state = useSalonCountries(api, 'pl');
    return null;
  }
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = await vi.importActual<{
    createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
  }>('react-dom/client');
  const root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
  try {
    await act(async () => root.render(createElement(Probe)));
    expect(state).toMatchObject({ failed: true, countries: [], loading: false });
    await act(async () => state.reload());
    expect(state).toMatchObject({ failed: false, countries: [warsaw] });
    expect(state.options).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('treats malformed lists as inconclusive', () => {
  expect(recover(null)).toBe('ambiguous');
  expect(outcome([null])).toBe('unknown');
});
