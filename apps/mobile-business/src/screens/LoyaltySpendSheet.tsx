import { useMemo, useCallback, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { Locale } from '../api';
import { toggled } from '../bonusRules';
import type { EarnService } from '../earnRules';
import type { Dictionary } from '../i18n';
import type { CashbackForm } from '../loyalty';
import { loyaltyWords } from '../loyaltyWords';
import { Button } from '../ui';
import {
  CatalogChoice,
  Choice,
  LoyaltySaveError,
  LoyaltySheet,
  Segments,
  styles,
} from './LoyaltyControls';

function catalog(items: EarnService[] | null) {
  if (!Array.isArray(items)) return null;
  return items.filter(
    (item) =>
      typeof item?.id === 'string' &&
      item.id.trim() &&
      typeof item.name === 'string' &&
      item.name.trim(),
  );
}

export function LoyaltySpendSheet(props: {
  t: Dictionary;
  locale: Locale;
  form: CashbackForm;
  services: EarnService[] | null;
  products: EarnService[] | null;
  startProducts: boolean;
  close: () => void;
  refreshNotice?: ReactNode;
  busy: boolean;
  error: string;
  save: (form: CashbackForm) => Promise<void>;
}) {
  const { t, form, locale, busy } = props;
  const w = loyaltyWords[locale];
  const [products, setProducts] = useState(props.startProducts);
  const [changes, setChanges] = useState<Partial<CashbackForm>>({});
  const current = { ...form, ...changes };
  const enable = products ? 'spendProducts' : 'spendServices';
  const ids = products ? 'spendProductIds' : 'spendServiceIds';
  const services = useMemo(() => catalog(props.services), [props.services]);
  const goods = useMemo(() => catalog(props.products), [props.products]);
  const items = products ? goods : services;
  const selected = current[ids];
  const checked = useMemo(() => new Set(selected), [selected]);
  const toggle = useCallback(
    (id: string) =>
      setChanges((previous) => ({ ...previous, [ids]: toggled(previous[ids] ?? form[ids], id) })),
    [ids, form],
  );
  const count = (on: boolean, list: string[], all: number) => (on ? list.length || all : 0);
  return (
    <LoyaltySheet
      title={w.spend}
      cancel={t.loyalty.cancel}
      close={() => {
        if (!busy) props.close();
      }}
      footer={
        <>
          {props.error && (
            <LoyaltySaveError inSheet message={props.error} offline={t.offline.title} />
          )}
          {props.refreshNotice}
          <Button
            disabled={!!props.refreshNotice}
            label={props.error ? t.retry : w.save}
            busy={busy}
            onPress={() => props.save(current)}
          />
        </>
      }
    >
      {services && goods && (
        <Segments
          labels={[
            t.services.title +
              ' · ' +
              count(current.spendServices, current.spendServiceIds, services.length),
            t.products.title +
              ' · ' +
              count(current.spendProducts, current.spendProductIds, goods.length),
          ]}
          second={products}
          disabled={busy}
          select={setProducts}
        />
      )}
      <View>
        <Choice
          role="switch"
          label={w.allow}
          disabled={busy}
          checked={current[enable]}
          select={() => setChanges({ ...changes, [enable]: !current[enable] })}
        />
        {current[enable] && (
          <>
            <Choice
              label={products ? w.allProducts : w.allServices}
              disabled={busy}
              checked={!selected.length}
              select={() => setChanges({ ...changes, [ids]: [] })}
            />
            {items?.map((item) => (
              <CatalogChoice
                id={item.id}
                key={item.id}
                label={item.name}
                disabled={busy}
                checked={checked.has(item.id)}
                toggle={toggle}
              />
            ))}
          </>
        )}
      </View>
      {current[enable] && (
        <Text style={styles.muted}>
          {items?.length === 0 ? (products ? t.products.empty : t.loyalty.noServices) : w.empty}
        </Text>
      )}
    </LoyaltySheet>
  );
}
