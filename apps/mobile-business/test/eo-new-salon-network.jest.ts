import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement, type ReactNode } from 'react';
import { ApiError, BusinessApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { BusinessNetwork } from '../src/network';
import { emptyNewSalon, type OrganizationAttempt } from '../src/newSalon';
import { NewSalonScreen, type PendingOrganization } from '../src/screens/NewSalonScreen';
import { SetupCard } from '../src/screens/SetupCard';
import * as ui from '../src/ui';
import { warsaw } from './salonCountries';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/useSalonCountries', () => ({
  useSalonCountries: () => ({ countries: [warsaw], options: [] }),
}));
jest.mock('../src/formDrafts', () => ({
  useClearFormDraft: () => jest.fn(),
  useFormDraft: () => [draft],
}));
const { renderToStaticMarkup: render } = jest.requireActual<{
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
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

function form() {
  const me = jest.fn(async () => ({ organizations: [company] }));
  const createOrganization = jest.fn(async () => company);
  const createLocation = jest.fn(async () => ({ id: 'loc' }));
  const locations = jest.fn<() => Promise<unknown[]>>().mockResolvedValue([]);
  const api = { me, createOrganization, createLocation, locations } as unknown as BusinessApi;
  let organization: PendingOrganization | null = null;
  const organizationAttempt = { current: null as OrganizationAttempt | null };
  const onCreated = jest.fn();
  const buttons = jest.spyOn(ui, 'Button');
  function submit() {
    buttons.mockClear();
    render(
      createElement(NewSalonScreen, {
        api,
        t: pl,
        locale: 'pl',
        organization,
        organizationAttempt,
        onOrganizationCreated: (next) => {
          organization = next;
        },
        onCreated,
        onBack: jest.fn(),
      }),
    );
    const create = buttons.mock.calls.find(([p]) => p.label === pl.newSalon.create)![0];
    return create.onPress();
  }
  me.mockResolvedValueOnce({ organizations: [] });
  return { submit, createOrganization, createLocation, locations, onCreated };
}

it('reconciles a stalled company and a lost salon reply even after an interrupted location check', async () => {
  jest.useFakeTimers();
  const f = form();
  f.createOrganization.mockImplementationOnce(() => new Promise<never>(() => {}));
  const pending = f.submit();
  await jest.advanceTimersByTimeAsync(30000);
  await pending;
  expect(f.createLocation).not.toHaveBeenCalled();
  f.createLocation.mockRejectedValueOnce(new TypeError('offline'));
  await f.submit();
  expect(f.createLocation).toHaveBeenCalledTimes(1);
  f.locations.mockRejectedValueOnce(new TypeError('offline'));
  await f.submit();
  expect(f.onCreated).not.toHaveBeenCalled();
  f.locations.mockResolvedValueOnce([{ ...draft, name: company.name }]);
  await f.submit();
  expect(f.onCreated).toHaveBeenCalledTimes(1);
  expect(f.createOrganization).toHaveBeenCalledTimes(1);
  expect(f.createLocation).toHaveBeenCalledTimes(1);
});

it.each(['name', 'postalCode'])('links a 422 detail to %s', async (path) => {
  const f = form();
  const problem = jest.fn();
  const state = React.useState;
  jest
    .spyOn(React, 'useState')
    .mockImplementation((initial?: unknown): ReturnType<typeof state> => {
      const pair = state(initial);
      return initial === null ? [null, problem] : pair;
    });
  const error = new ApiError(422, 'invalid', 'INVALID_FIELD', [{ path, message: 'invalid' }]);
  if (path === 'name') f.createOrganization.mockRejectedValueOnce(error);
  else f.createLocation.mockRejectedValueOnce(error);
  await f.submit();
  expect(problem).toHaveBeenCalledWith(path === 'name' ? 'orgName' : 'postalCode');
  expect(f.onCreated).not.toHaveBeenCalled();
});

it.each(['location', 'services', 'staff', 'workingHours'] as const)(
  'reports a failed %s read and releases the setup cache for retry',
  async (key) => {
    const salon = {
      orgId: 'org',
      locationId: 'loc',
      role: 'owner' as const,
      currency: 'PLN',
      city: 'Łódź',
      orgName: 'Studio',
      locationName: 'Studio',
    };
    const reads = {
      location: jest.fn(async () => ({})),
      services: jest.fn(async () => [{ active: true, id: 'service' }]),
      staff: jest.fn(async () => [{ active: true, id: 'staff', serviceIds: ['service'] }]),
      workingHours: jest.fn(async () => ({ weekly: [] })),
    };
    const error = new Error('offline');
    reads[key].mockRejectedValueOnce(error);
    const effect = jest.spyOn(React, 'useEffect');
    const steps = jest.fn(),
      failure = jest.fn();
    const state = jest.spyOn(React, 'useState');
    async function load() {
      state.mockReturnValueOnce([null, steps]).mockReturnValueOnce([null, failure]);
      effect.mockClear();
      render(
        createElement(SetupCard, {
          api: reads as unknown as BusinessApi,
          salon,
          t: pl,
          onOpen: jest.fn(),
        }),
      );
      const cleanup = effect.mock.calls[0]![0]();
      await new Promise((resolve) => setImmediate(resolve));
      cleanup?.();
    }
    await load();
    expect(failure).toHaveBeenCalledWith({ cause: error });
    await load();
    expect(steps).toHaveBeenLastCalledWith(
      expect.arrayContaining([{ step: 'services', done: true }]),
    );
    expect(reads[key]).toHaveBeenCalledTimes(2);
  },
);

it('offers a retry for an interrupted salon list and delivers the recovered list', async () => {
  const network = new BusinessNetwork();
  const fetch = jest
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(Response.json({ accessToken: 'access' }))
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(Response.json([{ id: 'loc' }]));
  const api = new BusinessApi(
    '',
    { get: async () => 'refresh', set: async () => {} },
    fetch,
    'test',
    network,
  );
  await api.restore();
  const result = api.locations('org');
  await new Promise((resolve) => setImmediate(resolve));
  const retry = network.snapshot()?.retry;
  expect(retry).toBeDefined();
  retry?.();
  await expect(result).resolves.toEqual([{ id: 'loc' }]);
  expect(network.snapshot()).toBeNull();
});
