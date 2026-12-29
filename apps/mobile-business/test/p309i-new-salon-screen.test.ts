import * as React from 'react';
import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { emptyNewSalon } from '../src/newSalon';
import { NewSalonScreen, type PendingOrganization } from '../src/screens/NewSalonScreen';
import * as ui from '../src/ui';
import { warsaw } from './salonCountries';

vi.mock('react', async (original) => ({ ...(await original<typeof React>()) }));
vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/useSalonCountries', () => ({
  useSalonCountries: () => ({ countries: [warsaw], options: [] }),
}));
vi.mock('../src/formDrafts', () => ({
  useClearFormDraft: () => clearDraft,
  useFormDraft: () => [draft],
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const company = { id: 'org', name: 'Studio', role: 'owner' };
const draft = {
  ...emptyNewSalon(warsaw),
  orgName: company.name,
  addressLine: 'Rynek 1',
  city: 'Łódź',
  postalCode: '90-001',
};
const clearDraft = vi.fn();
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  clearDraft.mockClear();
});

function setup() {
  let organization: PendingOrganization = company;
  const me = vi.fn(async () => ({ organizations: [company] }));
  const locations = vi.fn<() => Promise<unknown[]>>().mockResolvedValue([]);
  const createLocation = vi.fn(async () => ({}));
  const onCreated = vi.fn();
  const buttons = vi.spyOn(ui, 'Button');
  function submit() {
    buttons.mockClear();
    renderToStaticMarkup(
      createElement(NewSalonScreen, {
        api: { me, locations, createLocation } as unknown as BusinessApi,
        t: pl,
        locale: 'pl',
        organization,
        onOrganizationCreated: (next) => {
          organization = next;
        },
        onCreated,
        onBack: vi.fn(),
      }),
    );
    return buttons.mock.calls.find(([p]) => p.label === pl.newSalon.create)![0].onPress();
  }
  return { submit, me, locations, createLocation, onCreated };
}

it('keeps the draft until a missing creation ID is reconciled with the salon list', async () => {
  const f = setup();
  await f.submit();
  expect(f.onCreated).not.toHaveBeenCalled();
  expect(clearDraft).not.toHaveBeenCalled();
  f.locations.mockResolvedValueOnce([{ ...draft, name: company.name, id: 'loc' }]);
  await f.submit();
  expect(f.createLocation).toHaveBeenCalledTimes(1);
  expect(f.onCreated).toHaveBeenCalledTimes(1);
  expect(clearDraft).toHaveBeenCalledTimes(1);
});

it('does not repeat a lost write when the membership response omits the pending company', async () => {
  const f = setup();
  f.createLocation.mockRejectedValueOnce(new TypeError('offline'));
  await f.submit();
  f.me.mockResolvedValueOnce({ organizations: [] });
  await f.submit();
  expect(f.createLocation).toHaveBeenCalledTimes(1);
  expect(f.onCreated).not.toHaveBeenCalled();
  f.locations.mockResolvedValueOnce([{ ...draft, name: company.name, id: 'loc' }]);
  await f.submit();
  expect(f.onCreated).toHaveBeenCalledTimes(1);
  expect(f.createLocation).toHaveBeenCalledTimes(1);
});

it('does not reopen an existing company for creation when the salon list is malformed', async () => {
  vi.stubGlobal('localStorage', { 'beauty.business.pendingSalonOrganizations.org': '1' });
  const effect = vi.spyOn(React, 'useEffect');
  const locations = vi.fn(async () => ({}));
  const onOrganizationCreated = vi.fn();
  const onCreated = vi.fn();
  renderToStaticMarkup(
    createElement(NewSalonScreen, {
      api: {
        signedIn: true,
        me: async () => ({ organizations: [company] }),
        locations,
      } as unknown as BusinessApi,
      t: pl,
      locale: 'pl',
      organization: null,
      onOrganizationCreated,
      onCreated,
      onBack: vi.fn(),
    }),
  );
  const cleanup = effect.mock.calls[0]![0]();
  await new Promise((resolve) => setTimeout(resolve, 0));
  cleanup?.();
  expect(locations).toHaveBeenCalledWith(company.id);
  expect(onOrganizationCreated).not.toHaveBeenCalled();
  expect(onCreated).not.toHaveBeenCalled();
});
