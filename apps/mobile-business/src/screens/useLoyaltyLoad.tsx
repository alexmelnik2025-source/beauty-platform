import { screenRead } from '../network';
import { withNetworkTimeout } from './HistoryScreen';
import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';
import type { BusinessApi, LoyaltyProgram } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { Button, ErrorText } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { colors } from '../colors';

function section<T>(
  fetch: (signal: AbortSignal) => Promise<T>,
  valid: (data: T) => boolean,
  afterSave?: (previous: T | null, saved: T) => void,
  version?: (data: T) => number,
) {
  let value: T | null = null;
  let expires = 0;
  let invalidations = 0;
  let lastRead = 0;
  let publishedRead = 0;
  let lastWrite = 0;
  let committed = 0;
  const onSaved = new Set<(data: T) => void>();
  const fresh = () => (Date.now() < expires ? value : null);
  // Service overrides can change without a program version bump. Keep save ordering on ties.
  const compareVersion = (data: T) =>
    version && value !== null ? version(data) - version(value) : 0;
  function publish(data: T) {
    value = data;
    expires = Date.now() + 30_000;
  }
  return {
    fresh,
    onSaved,
    invalidate() {
      invalidations++;
      expires = 0;
    },
    async read(signal: AbortSignal) {
      const cached = fresh();
      if (cached !== null) return cached;
      const readId = ++lastRead;
      const start = committed;
      const generation = invalidations;
      try {
        const data = await withNetworkTimeout(fetch(signal), signal);
        if (!valid(data)) throw new Error('Invalid loyalty response');
        const order = compareVersion(data);
        if (
          !signal.aborted &&
          (order > 0 || (order === 0 && start === committed && readId > publishedRead))
        ) {
          publishedRead = Math.max(readId, publishedRead);
          publish(data);
          if (generation !== invalidations) expires = 0;
        }
        return value;
      } catch (error) {
        if (start !== committed) return value;
        throw error;
      }
    },
    async save(request: Promise<T>) {
      // A newer save supersedes this one even across screen remounts.
      const start = ++lastWrite;
      expires = 0;
      const saved = await request;
      if (start !== lastWrite) return false;
      committed = start;
      afterSave?.(value, saved);
      if (compareVersion(saved) < 0) return true;
      publish(saved);
      onSaved.forEach((listener) => listener(saved));
      return true;
    },
  };
}

export function validProgramBase(program: LoyaltyProgram) {
  return (
    typeof program?.enabled === 'boolean' &&
    Number.isSafeInteger(program.version) &&
    program.version >= 0 &&
    [program.spendServices, program.spendProducts].every(
      (flag) => flag === undefined || typeof flag === 'boolean',
    ) &&
    [program.spendServiceIds, program.spendProductIds].every(
      (ids) =>
        ids === undefined ||
        (Array.isArray(ids) && ids.every((id) => typeof id === 'string' && id.trim())),
    )
  );
}

function validCatalog(items: { id: string; name: string }[]) {
  return (
    Array.isArray(items) &&
    items.every(
      (item) =>
        typeof item?.id === 'string' &&
        item.id.trim() &&
        typeof item.name === 'string' &&
        item.name.trim(),
    )
  );
}

/** The periods of "Wyniki": the last month, three months and year. */
export const RESULT_MONTHS = [1, 3, 12] as const;

function createSections(api: BusinessApi, { orgId, locationId }: SalonChoice) {
  const history = section(
    (signal) => api.loyaltyTransactions(orgId, 100, signal),
    (rows) =>
      Array.isArray(rows) &&
      rows.every(
        (row) =>
          typeof row?.id === 'string' &&
          row.id.trim() &&
          (row.type === undefined || typeof row.type === 'string') &&
          (row.note == null || typeof row.note === 'string') &&
          (row.customer?.name == null || typeof row.customer.name === 'string'),
      ),
  );
  return {
    program: section(
      (signal) => api.loyaltyProgram(orgId, signal),
      validProgramBase,
      (previous, saved) => {
        // Transactions can start immediately after activation, even from another device.
        if (previous?.enabled !== saved.enabled) history.invalidate();
      },
      (program) => program.version,
    ),
    history,
    services: section(
      async (signal) => (await api.services(orgId, locationId, signal)).filter((s) => s.active),
      validCatalog,
    ),
    products: section(
      async (signal) => (await api.products(orgId, locationId, signal)).products,
      validCatalog,
    ),
    tiers: section(
      () => api.loyaltyTiers(orgId),
      (data) => Array.isArray(data?.tiers),
    ),
    promos: section(
      () => api.loyaltyBonusRules(orgId),
      (data) => Array.isArray(data?.rules),
    ),
    team: section((signal) => api.staff(orgId, locationId, signal), Array.isArray),
  };
}

// A new sign-in creates new salon choices, even for the same location.
const bySalon = new WeakMap<SalonChoice, ReturnType<typeof createSections>>();
export function loyaltySections(api: BusinessApi, salon: SalonChoice) {
  let sections = bySalon.get(salon);
  if (!sections) {
    sections = createSections(api, salon);
    bySalon.set(salon, sections);
  }
  return sections;
}

function createResults(api: BusinessApi, { orgId }: SalonChoice) {
  const results = (months: (typeof RESULT_MONTHS)[number]) =>
    section(
      (signal) => api.loyaltyResults(orgId, months, signal),
      (data) =>
        Array.isArray(data?.currencies) &&
        !!data.returns?.withBonuses &&
        !!data.returns.withoutBonuses,
    );
  return { 1: results(1), 3: results(3), 12: results(12) };
}
const resultsBySalon = new WeakMap<SalonChoice, ReturnType<typeof createResults>>();
export function loyaltyResults(api: BusinessApi, salon: SalonChoice) {
  let results = resultsBySalon.get(salon);
  if (!results) {
    results = createResults(api, salon);
    resultsBySalon.set(salon, results);
  }
  return results;
}

// Keep the editor mounted during conflict recovery, but never submit the stale snapshot.
export function useLoyaltyLoad<T>(
  load: ReturnType<typeof section<T>>,
  t: Dictionary,
  label: string,
) {
  const [data, setData] = useState<T | null>(load.fresh);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const pending = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  function refresh() {
    if (pending.current) return;
    load.invalidate();
    pending.current = true;
    setError(null);
    setRefreshing(true);
    setAttempt((n) => n + 1);
  }
  useEffect(() => {
    let active = true;
    pending.current = true;
    // Reconnect can arrive before the rejected read releases the pending guard.
    let retryRequested = false;
    const controller = screenRead(() => {
      if (!active) return;
      if (pending.current) retryRequested = true;
      else refresh();
    });
    load.onSaved.add(setData);
    void load
      .read(controller.signal)
      .then(
        (value) => {
          if (active) {
            setData(load.fresh() ?? value);
            setError(null);
          }
        },
        (cause) => {
          if (active) setError(errorText(cause, t));
        },
      )
      .finally(() => {
        if (active) {
          pending.current = false;
          if (retryRequested) refresh();
          else setRefreshing(false);
        }
      });
    return () => {
      active = false;
      load.onSaved.delete(setData);
      controller.abort();
    };
  }, [load, attempt, t]);
  // The shared banner owns offline retry. Keep refreshNotice truthy to block stale sheet saves.
  const offline = error === '';
  const notice = offline ? (
    <></>
  ) : error ? (
    <>
      <ErrorText>{error}</ErrorText>
      <Button
        kind="secondary"
        label={t.day.refresh}
        a11yLabel={t.day.refresh + ' · ' + label}
        onPress={refresh}
      />
    </>
  ) : !data || refreshing ? (
    <Text style={{ color: colors.text }}>{t.loading}</Text>
  ) : null;
  return {
    data,
    commit: load.save,
    refresh,
    notice,
    blocked: !!notice,
    offline,
    initial: !data && !error,
  };
}
