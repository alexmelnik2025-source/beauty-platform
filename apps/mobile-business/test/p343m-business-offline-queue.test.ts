import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi, type VatSettings } from '../src/api';
import { readDayNet, readVat, saveVat, vatChange } from '../src/dayNet';
import { pl } from '../src/locales/pl';
import { BusinessNetwork, OfflineError } from '../src/network';
import { OfflineBanner } from '../src/OfflineBanner';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
afterEach(() => vi.unstubAllGlobals());

const salon = { orgId: 'org', locationId: 'salon' };
const reports = '/v1/organizations/org/locations/salon/reports/';
const date = '2026-12-31';
const settings: VatSettings = {
  configured: true,
  vatPayer: true,
  serviceVatPercent: 8,
  productVatPercent: 23,
  serviceCommissionBase: 'gross',
  productCommissionBase: 'gross',
  firstDay: false,
};

async function session() {
  vi.stubGlobal('__DEV__', false);
  const network = new BusinessNetwork();
  const request = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  const api = new BusinessApi(
    '',
    { get: async () => 'refresh', set: async () => {} },
    (url, init) =>
      url === '/v1/auth/refresh'
        ? Promise.resolve(Response.json({ accessToken: 'access' }))
        : request(url, init),
    undefined,
    network,
  );
  await api.restore();
  const banner = () =>
    renderToStaticMarkup(createElement(OfflineBanner, { notice: network.snapshot(), t: pl }));
  const calls = () =>
    request.mock.calls.map(([url, init]) =>
      typeof init?.body === 'string'
        ? [init.method, url, JSON.parse(init.body)]
        : [init?.method, url],
    );
  return { api, network, request, banner, calls };
}

it('keeps the warning after a stale day report and avoids resaving a confirmed VAT change', async () => {
  const { api, network, request, banner, calls } = await session();
  const report = Promise.withResolvers<Response>();
  const write = Promise.withResolvers<Response>();
  const edits = { serviceVatPercent: '5' };
  const body = vatChange(settings, edits)!.body;
  request.mockReturnValueOnce(report.promise).mockReturnValueOnce(write.promise);
  const day = readDayNet(api, salon, date);
  const saving = saveVat(api, salon, body);
  expect(calls()).toEqual([
    ['GET', reports + 'day-net?date=' + date],
    [
      'PUT',
      reports + 'vat-settings',
      { vatPayer: true, serviceVatPercent: 5, productVatPercent: 23 },
    ],
  ]);
  expect(banner()).toBe('');

  write.reject(new TypeError('Connection lost after commit'));
  await expect(saving).rejects.toBeInstanceOf(OfflineError);
  report.resolve(Response.json({ date }));
  await expect(day).resolves.toMatchObject({ date });
  expect(banner()).toContain(pl.offline.title);
  expect(banner()).not.toContain(pl.offline.retry);

  network.reconnect();
  network.reconnect();
  expect(banner()).toBe('');
  request.mockResolvedValueOnce(Response.json({ ...settings, serviceVatPercent: 5 }));
  const confirmed = await readVat(api, salon);
  expect(vatChange(confirmed, edits)).toBeNull();
  expect(calls().slice(2)).toEqual([['GET', reports + 'vat-settings']]);
});

it('attempts offline VAT edits once in submission order and leaves unconfirmed edits for manual save', async () => {
  const { api, network, request, banner, calls } = await session();
  const first = { vatPayer: false };
  const latest = { vatPayer: true, serviceVatPercent: 5, productVatPercent: 23 };
  request.mockRejectedValue(new TypeError('Offline'));
  await expect(saveVat(api, salon, first)).rejects.toBeInstanceOf(OfflineError);
  expect(banner()).toContain(pl.offline.title);
  await expect(saveVat(api, salon, latest)).rejects.toBeInstanceOf(OfflineError);
  expect(banner()).not.toContain(pl.offline.retry);

  // Only the read can wait for reconnect. Neither failed PUT is queued for delivery.
  const pending = readVat(api, salon);
  await vi.waitFor(() => expect(banner()).toContain(pl.offline.retry));
  request.mockResolvedValueOnce(Response.json(settings));
  network.reconnect();
  network.reconnect();
  const current = await pending;
  expect(banner()).toBe('');
  const change = vatChange(current, { serviceVatPercent: '5' });
  expect(change?.body).toEqual(latest);
  expect(calls()).toEqual([
    ['PUT', reports + 'vat-settings', first],
    ['PUT', reports + 'vat-settings', latest],
    ['GET', reports + 'vat-settings'],
    ['GET', reports + 'vat-settings'],
  ]);

  // An explicit save should send just the latest edit, even if online fires again.
  request.mockResolvedValueOnce(Response.json({ ...settings, ...latest }));
  const saving = saveVat(api, salon, change!.body);
  network.reconnect();
  await expect(saving).resolves.toMatchObject(latest);
  expect(calls().slice(4)).toEqual([['PUT', reports + 'vat-settings', latest]]);
});

it('retries only the interrupted day report when the connection drops again during recovery', async () => {
  const { api, network, request, banner, calls } = await session();
  const interrupted = Promise.withResolvers<Response>();
  const recovered = Promise.withResolvers<Response>();
  request
    .mockRejectedValueOnce(new TypeError('Offline'))
    .mockReturnValueOnce(interrupted.promise)
    .mockReturnValueOnce(recovered.promise);
  const day = readDayNet(api, salon, date);
  await vi.waitFor(() => expect(banner()).toContain(pl.offline.retry));
  const staleRetry = network.snapshot()!.retry!;
  network.reconnect();
  staleRetry();
  expect(banner()).toContain('aria-busy="true"');
  expect(banner()).toContain('aria-disabled="true"');

  interrupted.reject(new TypeError('Offline again'));
  await vi.waitFor(() => expect(network.snapshot()?.retry).toBeDefined());
  staleRetry();
  expect(banner()).not.toContain('aria-busy="true"');
  expect(request).toHaveBeenCalledTimes(2);
  network.snapshot()!.retry!();
  network.reconnect();
  recovered.resolve(Response.json({ date, netGrosze: 4200 }));
  await expect(day).resolves.toEqual({ date, netGrosze: 4200 });
  network.reconnect();
  expect(banner()).toBe('');
  expect(calls()).toEqual(Array(3).fill(['GET', reports + 'day-net?date=' + date]));
});
