import { ApiError, type BusinessApi, type DayNet, type Locale, type VatSettings } from './api';
import { parsePercent, percentInput } from './commissions';

type Salon = { orgId: string; locationId: string };
const path = (salon: Salon, name: string) =>
  `/v1/organizations/${encodeURIComponent(salon.orgId)}/locations/${encodeURIComponent(salon.locationId)}/reports/${name}`;

/** What stays with the salon. For the owner only; null = an older server, which has no such report. */
export async function readDayNet(api: BusinessApi, salon: Salon, date: string) {
  try {
    return await api['authed']<DayNet>(
      'GET',
      path(salon, 'day-net?date=' + encodeURIComponent(date)),
    );
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 501)) return null;
    throw e;
  }
}

export const readVat = (api: BusinessApi, salon: Salon) =>
  api['authed']<VatSettings>('GET', path(salon, 'vat-settings'));

export const saveVat = (api: BusinessApi, salon: Salon, body: VatBody) =>
  api['authed']<VatSettings>('PUT', path(salon, 'vat-settings'), body);

/** The server sends amounts to subtract as positive numbers. */
export function minus(amount: number, money: (amount: number) => string) {
  if (!Number.isFinite(amount)) return '—';
  if (amount === 0) return money(0);
  return (amount > 0 ? '−\u00a0' : '+\u00a0') + money(Math.abs(amount));
}

/** A result: a loss is written with the same minus as the amounts above it. */
export const result = (amount: number, money: (amount: number) => string) =>
  !Number.isFinite(amount) ? '—' : amount < 0 ? minus(-amount, money) : money(amount);

/** What the owner changed on the form and has not saved. The rates are kept as typed. */
export type VatEdits = {
  vatPayer?: boolean;
  serviceVatPercent?: string;
  productVatPercent?: string;
  serviceCommissionBase?: VatSettings['serviceCommissionBase'];
  productCommissionBase?: VatSettings['productCommissionBase'];
};
export const vatRates = ['serviceVatPercent', 'productVatPercent'] as const;
export const vatBases = ['serviceCommissionBase', 'productCommissionBase'] as const;
type VatRate = (typeof vatRates)[number];
type VatBody = Partial<Omit<VatSettings, 'configured' | 'vatPayer' | 'firstDay'>> & {
  vatPayer: boolean;
};

export const vatRateText = (saved: VatSettings, edits: VatEdits, rate: VatRate, locale: Locale) =>
  edits[rate] ?? percentInput(saved[rate], locale);

/** The request to send; `invalid` = rates to correct; null = nothing to save. */
export function vatChange(saved: VatSettings, edits: VatEdits) {
  const vatPayer = edits.vatPayer ?? saved.vatPayer;
  if (vatPayer === null) return null;
  // The rest of the form is hidden and changes nothing: the server keeps what was saved.
  if (!vatPayer) return saved.vatPayer === false ? null : { body: { vatPayer }, invalid: [] };
  const invalid: VatRate[] = [];
  const body: VatBody = { vatPayer };
  for (const rate of vatRates) {
    const typed = edits[rate];
    const value = typed === undefined ? saved[rate] : parsePercent(typed);
    if (value == null) invalid.push(rate);
    else body[rate] = value;
  }
  // Sent only when chosen here: another phone may have changed it since the form was opened.
  for (const base of vatBases) if (edits[base]) body[base] = edits[base];
  const same =
    !invalid.length &&
    saved.vatPayer === vatPayer &&
    [...vatRates, ...vatBases].every((key) => (body[key] ?? saved[key]) === saved[key]);
  return same ? null : { body, invalid };
}
