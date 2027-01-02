import { wrapText } from './profile/text';
import { memo, useMemo, useContext, useState } from 'react';
import { Text, View } from 'react-native';
import type { Locale, MarketChoice, MarketCountry } from '../api';
import { ClientMarketContext, type useClientMarket } from '../clientMarket';
import { errorText, validationField } from '../errors';
import { LOCALE_TAGS } from '../format';
import type { Dictionary } from '../i18n';
import { addressWords } from '../locales/marketAddress';
import { Button, Chip, colors, ErrorText, FieldInput, Pressable } from '../ui';
import { themedStyles, useTheme } from '../theme';

type Props = { t: Dictionary; locale: Locale };
type Address = NonNullable<MarketChoice['address']>;
type Field = keyof Address;
function addressDraft(address?: Address | null): Address {
  return {
    street: address?.street ?? '',
    postalCode: address?.postalCode ?? '',
    city: address?.city ?? '',
    phone: address?.phone ?? '',
  };
}

function countryName(c: MarketCountry, locale: Locale) {
  try {
    return new Intl.DisplayNames([LOCALE_TAGS[locale]], { type: 'region' }).of(c.country) ?? c.name;
  } catch {
    return c.name;
  }
}

export const MarketAddress = memo(function MarketAddress({ t, locale }: Props) {
  useTheme();
  const market = useContext(ClientMarketContext);
  const [open, setOpen] = useState(false);
  if (!market) return null;
  const { profile, selected, saving } = market;
  const saved = profile?.selection;
  const words = addressWords[locale];
  const title = selected
    ? [countryName(selected, locale), saved?.address?.city, selected.currency]
        .filter(Boolean)
        .join(' · ')
    : words.choose;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        aria-expanded={open}
        accessibilityState={{ expanded: open, disabled: saving }}
        disabled={saving}
        onPress={() => setOpen(!open)}
        style={styles.trigger}
      >
        <Text style={styles.title}>{title}</Text>
        <Text aria-hidden style={[styles.title, { flexShrink: 0 }]}>
          {open ? '⌃' : '›'}
        </Text>
      </Pressable>
      {!open && profile && (!profile.countries.length || (saved && !selected)) && (
        <ErrorText>! {words.unavailable}</ErrorText>
      )}
      {open &&
        (profile ? (
          <Editor
            key={market.revision}
            market={market}
            t={t}
            locale={locale}
            close={() => setOpen(false)}
          />
        ) : market.error ? (
          <View>
            <ErrorText>{errorText(market.error, t)}</ErrorText>
            <Button label={t.retry} kind="link" onPress={market.reload} />
          </View>
        ) : (
          <Text style={{ color: colors.plain }}>{t.loading}</Text>
        ))}
    </View>
  );
});

function Editor({
  market,
  t,
  locale,
  close,
}: Props & { market: ReturnType<typeof useClientMarket>; close: () => void }) {
  const { profile, saving } = market;
  const saved = profile?.selection;
  const [country, choose] = useState(saved?.country);
  const [withAddress, changeMode] = useState(!!saved?.address);
  const [draft, setDraft] = useState(() => addressDraft(saved?.address));
  const [invalid, setInvalid] = useState<Field[]>([]);
  const [failure, setFailure] = useState<unknown>();
  const words = addressWords[locale];
  const countries = useMemo(
    () => profile?.countries.map((c) => ({ ...c, label: countryName(c, locale) })),
    [profile?.countries, locale],
  );
  const settings = profile?.countries.find((c) => c.country === country);
  // The server specifies the display order, but all four fields are required.
  const fields = [
    ...new Set<Field>([
      ...(settings?.addressFields ?? []),
      'street',
      'postalCode',
      'city',
      'phone',
    ]),
  ];
  const labels = {
    street: t.shipping.street,
    city: t.shipping.city,
    postalCode: words.postalCode,
    phone: t.book.phone,
  };
  const unavailable =
    !profile?.countries.length ||
    (!!country && !settings) ||
    (!!country && country === market.rejected);
  const changing = saved && country !== saved.country;

  async function submit() {
    if (!settings || saving) return;
    const { country, phonePrefix, localPhonePattern, postalCodePattern } = settings;
    const digits = draft.phone.replace(/[\s()-]/g, '');
    const phone = digits.startsWith('+') ? digits : phonePrefix + digits;
    const address = {
      street: draft.street.trim(),
      city: draft.city.trim(),
      postalCode: draft.postalCode.trim(),
      phone,
    };
    const errors: Field[] = [];
    if (withAddress) {
      if (!address.street) errors.push('street');
      if (!address.city) errors.push('city');
      if (!new RegExp(postalCodePattern).test(address.postalCode)) errors.push('postalCode');
      if (
        !phone.startsWith(phonePrefix) ||
        !/^\+[1-9]\d{6,14}$/.test(phone) ||
        !new RegExp(localPhonePattern).test(phone.slice(phonePrefix.length))
      )
        errors.push('phone');
    }
    setInvalid(errors);
    setFailure(undefined);
    if (errors.length) return;
    try {
      if (await market.save({ country, address: withAddress ? address : null })) close();
    } catch (error) {
      if (!validationField(error, ['country'])) {
        const rejected = fields.filter((field) => validationField(error, ['address.' + field]));
        if (rejected.length) setInvalid(rejected);
        else setFailure(error);
      }
    }
  }

  return (
    <View style={styles.form}>
      <View style={[styles.countries, unavailable && styles.invalid]}>
        <Text style={styles.label}>{words.country}</Text>
        <View style={styles.row}>
          {countries?.map((c) => (
            <Chip
              key={c.country}
              disabled={saving}
              label={c.label}
              pressed={country === c.country}
              onPress={() => {
                if (c.country !== country) {
                  choose(c.country);
                  setDraft(addressDraft(c.country === saved?.country ? saved.address : null));
                  setInvalid([]);
                  setFailure(undefined);
                }
              }}
            />
          ))}
        </View>
        {unavailable && (
          <>
            <ErrorText>! {words.unavailable}</ErrorText>
            <Button label={t.retry} onPress={market.reload} kind="link" />
          </>
        )}
      </View>
      {settings && (
        <>
          <View style={styles.row}>
            {[false, true].map((mode) => (
              <Chip
                key={String(mode)}
                label={mode ? words.address : words.manual}
                pressed={mode === withAddress}
                disabled={saving}
                onPress={() => {
                  changeMode(mode);
                  setInvalid([]);
                  setFailure(undefined);
                }}
              />
            ))}
          </View>
          {withAddress ? (
            fields.map((field) => (
              <View key={field} style={{ gap: 4 }}>
                <Text style={styles.label}>
                  {labels[field]}
                  {field === 'phone' ? ' · ' + settings.phonePrefix : ''}
                </Text>
                <FieldInput
                  accessibilityLabel={labels[field]}
                  value={draft[field]}
                  editable={!saving}
                  maxLength={{ street: 200, city: 100, postalCode: 20, phone: 32 }[field]}
                  keyboardType={field === 'phone' ? 'phone-pad' : 'default'}
                  style={styles.input}
                  error={
                    invalid.includes(field)
                      ? field === 'phone'
                        ? words.invalidPhone
                        : field === 'postalCode'
                          ? words.invalidPostal
                          : t.shipping.invalid
                      : undefined
                  }
                  onChangeText={(value) => {
                    setDraft((current) => ({ ...current, [field]: value }));
                    setInvalid((current) => current.filter((f) => f !== field));
                    setFailure(undefined);
                  }}
                />
              </View>
            ))
          ) : saved?.address ? (
            <Text style={styles.label}>{words.replace}</Text>
          ) : null}
          {failure != null && <ErrorText>{errorText(failure, t)}</ErrorText>}
          <Button
            busy={saving}
            disabled={unavailable}
            label={changing ? words.confirm : words.save}
            onPress={() => void submit()}
          />
        </>
      )}
    </View>
  );
}
const styles = themedStyles(() => ({
  trigger: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  title: { ...wrapText, fontSize: 15, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  label: { ...wrapText, fontSize: 15, color: colors.ink },
  form: { gap: 12, paddingBottom: 14 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  countries: { gap: 6 },
  input: {
    minHeight: 48,
    padding: 10,
    borderWidth: 1,
    borderRadius: 10,
    borderColor: colors.field,
    color: colors.ink,
    backgroundColor: colors.card,
    fontSize: 16,
  },
  invalid: { borderWidth: 1, borderRadius: 10, borderColor: colors.danger, padding: 8 },
}));
