import { screenRead } from '../network';
import { withNetworkTimeout } from './HistoryScreen';
import { FieldError } from '../formFields';
import { useId, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
  PixelRatio,
  type TextInputProps,
} from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type CatalogProduct,
  type Locale,
  type ProductFormBody,
  type ProductFormSettings,
} from '../api';
import { parseBarcode } from '../barcode';
import { formatPrice } from '../day';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import { photoType, uploadErrorText } from '../salonPhotos';
import { parseStock } from '../stock';
import { parseTip } from '../tip';
import { Button, colors, ErrorText, Pressable } from '../ui';
import {
  categories,
  conflictingCodes,
  eanPattern,
  validScan,
  margin,
  productFields,
  purchaseNet,
  serialize,
  variantFields,
  type Fields,
  type VariantFields,
} from './productFormModel';
import { formWords } from './productFormWords';
import { PurchaseVat, purchaseLabel, Toggle } from './ProductPurchase';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

function Field({
  stacked,
  label,
  error,
  ...props
}: TextInputProps & { stacked: boolean; label: string; error?: string }) {
  const errorId = useId();
  return (
    <View style={props.multiline ? s.description : !stacked && s.grow}>
      <View style={[s.box, error ? { borderColor: colors.danger } : null]}>
        <Text style={s.caption}>{label}</Text>
        <TextInput
          accessibilityLabel={label}
          aria-describedby={error ? errorId : undefined}
          accessibilityHint={error}
          aria-invalid={!!error}
          {...props}
          style={[s.input, props.multiline && { minHeight: 66, textAlignVertical: 'top' }]}
        />
      </View>
      <FieldError message={error} nativeID={errorId} />
    </View>
  );
}
function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <View style={s.card}>
      {title && <Text style={s.section}>{title}</Text>}
      {children}
    </View>
  );
}
type Props = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  /** VAT inside product prices, %; null = the salon does not pay it, undefined = not known yet. */
  vat?: number | null;
  /** N74: the code just scanned: its card is looked up in the catalogue at once. */
  barcode?: string;
  onCancel: () => void;
  onSaved: () => void;
};
export function ProductForm({ api, t, locale, salon, vat, barcode, onCancel, onSaved }: Props) {
  const fontScale = PixelRatio.getFontScale();
  // Browser text adjustment can double the rendered text without changing fontScale.
  const [largeText, setLargeText] = useState(false);
  const stacked = fontScale >= 1.5 || largeText;
  const fields = stacked ? s.column : s.row;
  const w = formWords[locale],
    p = t.products;
  const owner = salon.role !== 'staff';
  const form = useMemo(
    () => api.productForm(salon.orgId, salon.locationId),
    [api, salon.orgId, salon.locationId],
  );
  const [settings, setSettings] = useState<ProductFormSettings>();
  const [pending, setPending] = useState(false);
  const [f, set, reset] = useFormDraft('products.form', productFields());
  const [second, step, resetStep] = useFormDraft('products.second', false);
  const catalogRead = useRef<AbortController | null>(null);
  useEffect(() => () => catalogRead.current?.abort(), [form]);
  const patch = (data: Partial<Fields>) => {
    // A pending draft or scanned card must not replace later manual edits.
    catalogRead.current?.abort();
    setPending(false);
    set((old) => ({ ...old, ...data }));
  };
  const [query, setQuery] = useState('');
  const [matches, show] = useState<CatalogProduct[]>([]);
  const [busy, working] = useState(false);
  const locked = useRef(false);
  const [uncertain, setUncertain, resetUncertain] = useFormDraft('products.uncertain', false);
  const [showWarning, setShowWarning] = useState(false);
  const [settingsError, setSettingsError] = useState('');
  const [attempt, retrySettings] = useState(0);
  const [previewErrors, setPreviewErrors] = useState<Record<string, string>>({});
  const [codeErrors, setCodeErrors] = useState<Record<string, string>>({});
  function begin() {
    if (locked.current) return false;
    locked.current = true;
    working(true);
    return true;
  }
  function release() {
    locked.current = false;
    working(false);
  }
  const [error, fail] = useState('');
  const [errors, mark] = useState<Record<string, string>>({});
  const [previews, preview] = useState<Record<string, string>>({});
  const [edit, open] = useState<number | null>(null);
  const [v, change] = useState(variantFields());
  const [checked, check] = useState(false);
  const [camera, setCamera] = useState<typeof import('expo-camera') | null>(null);
  const scanned = useRef(false);
  const money = (n: number) => formatPrice(n, salon.currency, locale);
  const profit = vat === undefined ? null : margin(f.price, f.cost, vat, f.costHasVat);
  const liveErrors: Record<string, string> = {};
  for (const key of ['price', 'cost', 'compare'] as const) {
    if (parseTip(f[key]) == null) liveErrors[key] = p.priceInvalid;
  }
  if (f.track && parseStock(f.low) === undefined) liveErrors.low = p.stockInvalid;
  if (f.track && !f.variants.length && parseStock(f.stock) === undefined)
    liveErrors.stock = p.stockInvalid;
  if (parseBarcode(f.barcode) === undefined) liveErrors.barcode = p.barcodeInvalid;
  const priceMissing = !f.variants.length && !f.price.trim();
  const disabled = busy || (second && (priceMissing || Object.keys(liveErrors).length > 0));
  const fixed = !!f.catalogProductId;
  const photoIds = f.photoIds;
  const image = (id: string) =>
    previews[id] ?? (fixed ? api.absoluteUrl('/v1/public/photos/' + id) : undefined);
  const clear = () => {
    reset();
    resetStep();
    resetUncertain();
  };
  const cancel = () => {
    clear();
    onCancel();
  };
  useEffect(() => {
    const read = screenRead(() => retrySettings((n) => n + 1));
    setSettingsError('');
    withNetworkTimeout(form.settings(read.signal), read.signal).then(
      (value) => {
        if (!read.signal.aborted) setSettings(value);
      },
      (e) => {
        if (!read.signal.aborted) setSettingsError(errorText(e, t));
      },
    );
    return () => read.abort();
  }, [form, t, attempt]);
  useEffect(() => {
    if (fixed) return;
    let live = true;
    const missing = photoIds.filter((id) => !previews[id] && !previewErrors[id]);
    if (missing.length)
      void Promise.allSettled(missing.map((id) => form.preview(id))).then((results) => {
        if (!live) return;
        const loaded: Record<string, string> = {};
        const failed: Record<string, string> = {};
        results.forEach((result, index) => {
          if (result.status === 'fulfilled') loaded[result.value.id] = result.value.uri;
          else failed[missing[index]!] = errorText(result.reason, t);
        });
        preview((old) => ({ ...old, ...loaded }));
        setPreviewErrors((old) => ({ ...old, ...failed }));
      });
    return () => {
      live = false;
    };
  }, [form, photoIds, fixed, previews, previewErrors, t]);
  const previewError = !fixed && photoIds.map((id) => previewErrors[id]).find(Boolean);
  function selectCard(card: CatalogProduct) {
    catalogRead.current?.abort();
    show([]);
    setQuery('');
    if (card.offeredHere) {
      fail(w.duplicate);
      return;
    }
    fail('');
    patch({
      catalogProductId: card.id,
      name: card.name,
      brand: card.brand ?? '',
      productType: card.productType ?? '',
      description: card.description ?? '',
      category: card.category,
      photoIds: card.photoIds ?? (card.photoId ? [card.photoId] : []),
      barcode: card.matchedEan ?? card.ean ?? '',
      variants: f.variants.map((row) => ({ ...row, photoId: null })),
    });
  }
  async function search(value: string, scan = false) {
    catalogRead.current?.abort();
    setQuery(value);
    show([]);
    fail('');
    if (value.trim().length < 2) return;
    const read = screenRead(() => void search(value, scan));
    catalogRead.current = read;
    try {
      const { products } = await withNetworkTimeout(
        api.catalogSearch(salon.orgId, salon.locationId, value.trim(), read.signal),
        read.signal,
      );
      if (read.signal.aborted) return;
      const exact = products.filter(
        (card) =>
          card.ean === value || card.matchedEan?.padStart(14, '0') === value.padStart(14, '0'),
      );
      if (
        scan &&
        exact.length === 1 &&
        !f.barcode &&
        !f.productType &&
        !f.name &&
        !f.brand &&
        !f.description &&
        !f.variants.length &&
        !f.photoIds.length
      ) {
        selectCard(exact[0]!);
        return;
      }
      const results = scan ? exact : products;
      show(results);
      if (!results.length) {
        fail(t.shop.nothingFound);
        if (scan && !f.barcode) patch({ barcode: value });
      }
    } catch (e) {
      if (!read.signal.aborted)
        fail(e instanceof ApiError && e.code === 'INVALID_EAN' ? w.invalidEan : errorText(e, t));
    }
  }
  useEffect(() => {
    if (barcode) void search(barcode, true);
  }, [barcode]);
  async function scan() {
    try {
      const module = await import('expo-camera');
      const permission = await module.Camera.requestCameraPermissionsAsync();
      if (!permission.granted) {
        fail(w.camera);
        return;
      }
      scanned.current = false;
      setCamera(module);
    } catch {
      fail(w.camera);
    }
  }
  async function addPhoto() {
    if (!begin()) return;
    fail('');
    try {
      const picker = await import('expo-image-picker');
      const result = await picker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.75,
      });
      const asset = result.assets?.[0];
      if (!asset) return;
      const blob = await (await fetch(asset.uri)).blob();
      const file = await form.upload(blob, photoType(asset.mimeType, blob.type));
      preview((old) => ({ ...old, [file.id]: asset.uri }));
      patch({ photoIds: [...photoIds, file.id] });
    } catch (e) {
      fail(uploadErrorText(e, t) ?? errorText(e, t));
    } finally {
      release();
    }
  }
  async function resume(d: ProductFormBody) {
    if (!begin()) return;
    catalogRead.current?.abort();
    const read = screenRead(() => void resume(d));
    catalogRead.current = read;
    try {
      const fields = productFields(d);
      if (d.catalogProductId) {
        const card = await withNetworkTimeout(
          api.catalogCard(salon.orgId, salon.locationId, d.catalogProductId, read.signal),
          read.signal,
        );
        if (read.signal.aborted) return;
        fields.photoIds = card.photoIds ?? (card.photoId ? [card.photoId] : []);
      }
      fields.market = !!settings?.marketVerified && fields.market;
      fields.courier = !!settings?.shipping && fields.courier;
      show([]);
      setQuery('');
      setPending(false);
      set(fields);
      setCodeErrors({});
      mark({});
      fail('');
    } catch (e) {
      if (!read.signal.aborted) fail(errorText(e, t));
    } finally {
      release();
    }
  }
  async function submit(action: 'next' | 'draft' | 'active') {
    if (locked.current) return;
    catalogRead.current?.abort();
    if (uncertain && action !== 'next') {
      setShowWarning(true);
      return;
    }
    const invalid: Record<string, string> = {};
    if (!f.name.trim()) invalid.name = p.nameRequired;
    if (action !== 'next') {
      Object.assign(invalid, liveErrors);
      if (action === 'active' && priceMissing) invalid.price = p.priceInvalid;
      if (
        f.courier &&
        (action === 'active' || !!f.weight) &&
        (!/^\d+$/.test(f.weight) || Number(f.weight) < 1 || Number(f.weight) > 1000000)
      )
        invalid.weight = w.invalid;
    }
    mark(invalid);
    fail('');
    if (Object.keys(invalid).length) {
      step(!invalid.name);
      return;
    }
    if (action === 'next') {
      step(true);
      return;
    }
    if (f.costHasVat && vat === undefined) {
      // Without the rate the price with VAT would be saved as the one without it.
      fail(t.error.network);
      return;
    }
    if (!begin()) return;
    const body = serialize(f, action, vat);
    setCodeErrors({});
    // Keep a reopened form from resending a write whose response was lost.
    setUncertain(true);
    try {
      setPending(false);
      const result = await form.save(body);
      if (result?.status === 'pending') {
        setUncertain(false);
        setPending(true);
        release();
        return;
      }
    } catch (e) {
      release();
      if (!(e instanceof ApiError) || e.status < 400 || e.status >= 500 || e.status === 408) return;
      setUncertain(false);
      if (e.code === 'CATALOG_REVIEW' || e.code === 'INVALID_EAN') {
        fail(e.code === 'CATALOG_REVIEW' ? w.review : w.invalidEan);
        return;
      }
      if (e.code !== 'EAN_TAKEN' && e.code !== 'BARCODE_TAKEN') {
        fail(errorText(e, t));
        return;
      }
      step(true);
      const message = e.code === 'EAN_TAKEN' ? t.shop.eanTaken : p.barcodeTaken;
      const codes = conflictingCodes(body, e.code, e.details);
      if (!codes.length) mark({ barcode: message });
      else
        setCodeErrors(
          Object.fromEntries(
            codes.map((value) => [value, codes.length === 1 ? message : w.checkCode]),
          ),
        );
      return;
    }
    setUncertain(false);
    clear();
    onSaved();
  }
  const duplicateCode = !!v.ean && f.variants.some((row, i) => i !== edit && row.ean === v.ean);
  const duplicate = f.variants.some(
    (row, i) => i !== edit && row.label.toLowerCase() === v.label.trim().toLowerCase(),
  );
  const invalidCode = !!v.ean && !eanPattern.test(v.ean);
  function finish() {
    check(true);
    if (v.costHasVat && vat === undefined) {
      fail(t.error.network);
      return;
    }
    const purchase = purchaseNet(v.cost, v.costHasVat, vat);
    if (
      !v.label.trim() ||
      duplicate ||
      !v.price.trim() ||
      parseTip(v.price) == null ||
      purchase === undefined ||
      parseStock(v.stock) === undefined ||
      duplicateCode ||
      invalidCode ||
      edit === null
    )
      return;
    const variants = [...f.variants];
    variants[edit] = {
      label: v.label.trim(),
      priceGrosze: parseTip(v.price)!,
      purchasePriceGrosze: purchase,
      stockQuantity: parseStock(v.stock),
      sku: v.sku.trim() || null,
      ean: v.ean || null,
      photoId: v.photoId,
    };
    patch({ variants, track: f.track || !!v.stock });
    open(null);
  }
  function editRow(index: number) {
    const row = f.variants[index];
    change(
      row
        ? variantFields(row)
        : { ...variantFields(), price: f.price, cost: f.cost, costHasVat: f.costHasVat },
    );
    check(false);
    fail('');
    open(index);
  }
  function field(
    key: keyof Fields,
    label: string,
    maxLength = 80,
    keyboardType: TextInputProps['keyboardType'] = 'default',
    readonly = false,
  ) {
    return (
      <Field
        stacked={stacked}
        label={label}
        value={String(f[key] ?? '')}
        placeholder={key === 'compare' ? '—' : undefined}
        placeholderTextColor={colors.placeholder}
        error={liveErrors[key] || errors[key]}
        editable={!readonly && !busy}
        maxLength={maxLength}
        keyboardType={keyboardType}
        multiline={key === 'description'}
        onChangeText={(value) => {
          patch({ [key]: value });
          mark({ ...errors, [key]: '' });
        }}
      />
    );
  }
  function variantField(
    key: Exclude<keyof VariantFields, 'costHasVat'>,
    label: string,
    invalid: boolean,
    keyboardType: TextInputProps['keyboardType'] = 'default',
  ) {
    return (
      <Field
        stacked={stacked}
        label={label}
        value={v[key] ?? ''}
        maxLength={key === 'label' ? 40 : key === 'sku' ? 64 : 14}
        keyboardType={keyboardType}
        error={
          key === 'ean' && duplicateCode
            ? w.duplicate
            : key === 'ean' && codeErrors[v.ean]
              ? codeErrors[v.ean]
              : checked && invalid
                ? key === 'label' && duplicate
                  ? w.duplicate
                  : w.invalid
                : undefined
        }
        onChangeText={(value) => change({ ...v, [key]: value })}
      />
    );
  }
  const title = (
    <Text accessibilityRole="header" style={s.title}>
      {p.newName}
    </Text>
  );
  const scanButton = <Button label={w.scan} compact kind="secondary" onPress={scan} />;
  const scanner = camera ? (
    <View style={{ gap: 8 }}>
      <camera.CameraView
        style={{ height: 230 }}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a'] }}
        onMountError={() => {
          setCamera(null);
          fail(w.camera);
        }}
        onBarcodeScanned={({ data }) => {
          if (scanned.current) return;
          scanned.current = true;
          setCamera(null);
          if (!validScan(data)) {
            fail(w.invalidEan);
            return;
          }
          if (edit !== null) change({ ...v, ean: data });
          else void search(data, true);
        }}
      />
      <Button label={p.cancel} kind="link" onPress={() => setCamera(null)} />
    </View>
  ) : null;
  return (
    <KeyboardAvoidingView
      testID="products"
      style={s.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {Platform.OS === 'web' && (
        <Text
          aria-hidden
          style={[{ color: colors.text }, s.measure]}
          onLayout={(e) => setLargeText(e.nativeEvent.layout.height > 26)}
        >
          M
        </Text>
      )}
      <View style={[s.header, stacked && s.wrap]}>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => (second ? step(false) : cancel())}
          style={stacked ? s.headerAction : s.side}
        >
          <Text style={s.caption}>{second ? '‹ ' + w.back : p.cancel}</Text>
        </Pressable>
        {!stacked && title}
        <View style={stacked ? s.headerAction : s.side}>
          {!second && owner && (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void submit('draft')}
              style={{ minHeight: 44, justifyContent: 'center', alignItems: 'flex-end' }}
            >
              <Text style={s.caption}>{w.draft}</Text>
            </Pressable>
          )}
        </View>
      </View>
      <ScrollView
        key={String(second)}
        pointerEvents={busy ? 'none' : 'auto'}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.body}
      >
        {stacked && title}
        {settingsError ? (
          <View>
            <ErrorText>{settingsError}</ErrorText>
            <Button label={t.retry} onPress={() => retrySettings((n) => n + 1)} />
          </View>
        ) : null}
        {previewError ? (
          <View>
            <ErrorText>{previewError}</ErrorText>
            <Button label={t.retry} onPress={() => setPreviewErrors({})} />
          </View>
        ) : null}
        {!second ? (
          <>
            {owner &&
              !f.draftId &&
              settings?.drafts.map((d) => (
                <Button
                  key={d.draftId}
                  kind="secondary"
                  disabled={busy}
                  label={w.draft + ' · ' + d.name}
                  onPress={() => resume(d)}
                />
              ))}
            <Section>
              {scanner ??
                (fixed ? (
                  <>
                    <Text style={{ color: colors.success }}>{w.found}</Text>
                    <Button
                      label={t.shop.unlink}
                      kind="link"
                      onPress={() =>
                        patch({
                          catalogProductId: null,
                          photoIds: [],
                          barcode: '',
                          variants: f.variants.map((row) => ({ ...row, photoId: null })),
                        })
                      }
                    />
                  </>
                ) : (
                  <>
                    <View style={fields}>
                      {stacked && <Text style={s.caption}>{w.search}</Text>}
                      <TextInput
                        multiline
                        accessibilityLabel={w.search}
                        placeholder={stacked ? undefined : w.search}
                        placeholderTextColor={colors.ink}
                        value={query}
                        onChangeText={(value) => void search(value)}
                        style={[s.input, !stacked && s.grow, { minHeight: 48 }]}
                      />
                      {scanButton}
                    </View>
                    {matches.map((card) => (
                      <Button
                        kind="link"
                        key={card.id}
                        label={[card.name, card.brand, card.matchedEan].filter(Boolean).join(' · ')}
                        onPress={() => selectCard(card)}
                      />
                    ))}
                  </>
                ))}
            </Section>
            <Section title={w.photos}>
              <View style={s.wrap}>
                {photoIds.map((id, i) => (
                  <View key={id} style={{ width: 88 }}>
                    <Image source={{ uri: image(id) }} style={s.photo} />
                    {!fixed && (
                      <View style={{ flexDirection: 'row' }}>
                        {i > 0 && (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={w.move + ' ' + (i + 1)}
                            onPress={() => {
                              const ids = [...photoIds];
                              ids.splice(i, 1);
                              ids.splice(i - 1, 0, id);
                              patch({ photoIds: ids });
                            }}
                            style={s.icon}
                          >
                            <Text style={{ color: colors.text }}>←</Text>
                          </Pressable>
                        )}
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={p.remove + ' ' + (i + 1)}
                          style={s.icon}
                          onPress={() =>
                            patch({
                              photoIds: photoIds.filter((x) => x !== id),
                              variants: f.variants.map((row) =>
                                row.photoId === id ? { ...row, photoId: null } : row,
                              ),
                            })
                          }
                        >
                          <Text style={{ color: colors.text }}>×</Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                ))}
                {!fixed && photoIds.length < 6 && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={w.photos + ' +'}
                    disabled={busy}
                    style={[s.photo, s.icon, { borderStyle: 'dashed' }]}
                    onPress={() => void addPhoto()}
                  >
                    <Text style={{ fontSize: 26, color: colors.muted }}>+</Text>
                  </Pressable>
                )}
              </View>
              <Text style={s.caption}>{w.hint}</Text>
            </Section>
            <Section title={w.product}>
              {field('name', w.name, 120, 'default', fixed)}
              <View style={fields}>
                {field('brand', w.brand, 60, 'default', fixed)}
                {field('productType', w.type, 80, 'default', fixed)}
              </View>
              {field('description', w.description, 2000, 'default', fixed)}
              <Text style={s.section}>{w.category}</Text>
              <View style={s.wrap}>
                {categories.map((category, i) => (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={w.categories[i]}
                    aria-pressed={f.category === category}
                    accessibilityState={{ selected: f.category === category }}
                    key={category}
                    disabled={fixed}
                    onPress={() => patch({ category })}
                    style={[s.pill, f.category === category && { backgroundColor: colors.accent }]}
                  >
                    <Text style={{ color: f.category === category ? colors.onAccent : colors.ink }}>
                      {w.categories[i]}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </Section>
          </>
        ) : (
          <>
            <Section title={w.priceTitle + ' · ' + money(0).replace(/[\d.,\s]/g, '')}>
              <View style={fields}>
                {field('price', w.price, 12, 'decimal-pad')}
                {field('compare', w.compare, 12, 'decimal-pad')}
              </View>
            </Section>
            {owner && (
              <>
                <Section title={w.purchase}>
                  {field('cost', purchaseLabel(locale, vat, f.costHasVat), 12, 'decimal-pad')}
                  <PurchaseVat
                    locale={locale}
                    vat={vat}
                    cost={f.cost}
                    hasVat={f.costHasVat}
                    money={money}
                    onChange={(costHasVat) => patch({ costHasVat })}
                  />
                </Section>
                <Section>
                  <View style={s.margin}>
                    <Text style={s.text}>{vat ? w.marginNet : w.margin}</Text>
                    <Text style={[s.text, { fontWeight: '700' }]}>
                      {profit ? money(profit.value) + ' · ' + profit.percent + '%' : '—'}
                    </Text>
                  </View>
                </Section>
              </>
            )}
            <Section title={w.variants}>
              {f.variants.map((row, index) => (
                <Pressable
                  key={index}
                  accessibilityRole="button"
                  accessibilityHint={row.ean ? codeErrors[row.ean] : undefined}
                  onPress={() => editRow(index)}
                  style={s.variant}
                >
                  <Text style={s.text}>{row.label} ›</Text>
                  {row.ean && codeErrors[row.ean] ? (
                    <FieldError message={codeErrors[row.ean]} />
                  ) : null}
                  <Text style={s.caption}>
                    {[
                      money(row.priceGrosze),
                      f.track && fill(t.shop.pieces, { n: String(row.stockQuantity ?? 0) }),
                      row.ean && 'EAN ' + row.ean,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </Pressable>
              ))}
              <Pressable
                accessibilityRole="button"
                onPress={() => editRow(f.variants.length)}
                style={{ justifyContent: 'center' }}
              >
                <Text style={[s.text, { fontWeight: '700' }]}>{w.add}</Text>
              </Pressable>
            </Section>
            <Section title={w.warehouse}>
              <Toggle label={w.track} value={f.track} onChange={(track) => patch({ track })} />
              {(!f.variants.length || !!f.barcode || !!errors.barcode) && (
                <View style={{ gap: 10 }}>
                  {!f.variants.length && f.track && field('stock', w.stock, 14, 'number-pad')}
                  {field('barcode', w.barcode, 32)}
                </View>
              )}
              <View style={fields}>
                {f.track && field('low', w.low, 14, 'number-pad')}
                {field('supplier', w.supplier)}
              </View>
            </Section>
            <Section title={w.channels}>
              {settings?.clientShop === false ? (
                <Text style={s.caption}>{t.salonCountry.shopClosed}</Text>
              ) : (
                <Toggle
                  label={w.salon}
                  value={f.online}
                  onChange={(online) => patch({ online, market: online && f.market })}
                />
              )}
              {settings?.marketVerified && (
                <Toggle
                  label={w.market}
                  value={f.market}
                  onChange={(market) => patch({ market, online: market || f.online })}
                />
              )}
              {settings?.shipping && (
                <>
                  <Toggle
                    label={w.shipping}
                    value={f.courier}
                    onChange={(courier) => patch({ courier })}
                  />
                  {f.courier && field('weight', w.weight, 7, 'number-pad')}
                </>
              )}
            </Section>
          </>
        )}
      </ScrollView>
      {uncertain && !busy ? <ErrorText>{w.unknown}</ErrorText> : null}
      {pending ? (
        <Text style={s.caption} accessibilityLiveRegion="polite">
          {w.pending}
        </Text>
      ) : null}
      {error && edit === null ? <ErrorText>{error}</ErrorText> : null}
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        style={[s.primary, disabled && { opacity: 0.55 }]}
        onPress={() => void submit(second ? 'active' : 'next')}
      >
        <Text style={s.action}>{second ? w.save : w.next}</Text>
      </Pressable>
      {showWarning && (
        <Modal transparent animationType="fade" onRequestClose={() => setShowWarning(false)}>
          <View style={s.overlay}>
            <View style={s.sheet}>
              <ErrorText>{w.unknown}</ErrorText>
              <Button
                label={w.closeAndCheck}
                onPress={() => {
                  clear();
                  onSaved();
                }}
              />
              <Button label={w.back} kind="secondary" onPress={() => setShowWarning(false)} />
            </View>
          </View>
        </Modal>
      )}
      {edit !== null && (
        <Modal
          transparent
          animationType="slide"
          onRequestClose={() => (camera ? setCamera(null) : open(null))}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={s.overlay}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={p.cancel}
              style={{ flex: 1 }}
              onPress={() => {
                setCamera(null);
                open(null);
              }}
            />
            <View style={s.sheet}>
              <View style={s.handle} />
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12 }}>
                <Text style={s.title}>{[w.variant, v.label].filter(Boolean).join(' · ')}</Text>
                {variantField('label', w.size, !v.label.trim() || duplicate)}
                <View style={fields}>
                  {variantField(
                    'price',
                    w.price,
                    !v.price.trim() || parseTip(v.price) == null,
                    'decimal-pad',
                  )}
                </View>
                {owner && (
                  <View style={{ gap: 8 }}>
                    <Text style={s.section}>{w.purchase}</Text>
                    {variantField(
                      'cost',
                      purchaseLabel(locale, vat, v.costHasVat),
                      parseTip(v.cost) == null,
                      'decimal-pad',
                    )}
                    <PurchaseVat
                      locale={locale}
                      vat={vat}
                      cost={v.cost}
                      hasVat={v.costHasVat}
                      money={money}
                      onChange={(costHasVat) => change({ ...v, costHasVat })}
                    />
                  </View>
                )}
                <View style={fields}>
                  {variantField('stock', w.stock, parseStock(v.stock) === undefined, 'number-pad')}
                  {variantField('sku', 'SKU', false)}
                </View>
                {scanner ?? (
                  <View style={{ gap: 6 }}>
                    {variantField('ean', w.barcode + ' (EAN)', invalidCode, 'number-pad')}
                    {scanButton}
                  </View>
                )}
                {error ? <ErrorText>{error}</ErrorText> : null}
                <View style={s.box}>
                  <Text style={s.caption}>{w.photo}</Text>
                  <View style={s.wrap}>
                    <Button
                      label={w.main}
                      compact
                      kind={v.photoId ? 'link' : 'secondary'}
                      onPress={() => change({ ...v, photoId: null })}
                    />
                    {photoIds.map((id, i) => (
                      <Pressable
                        key={id}
                        accessibilityRole="button"
                        accessibilityLabel={w.photo + ' ' + (i + 1)}
                        aria-pressed={v.photoId === id}
                        accessibilityState={{ selected: v.photoId === id }}
                        onPress={() => change({ ...v, photoId: id })}
                      >
                        <Image
                          source={{ uri: image(id) }}
                          style={[
                            s.photo,
                            { width: 52, height: 52 },
                            v.photoId === id && { borderColor: colors.accent },
                          ]}
                        />
                      </Pressable>
                    ))}
                  </View>
                </View>
                {edit < f.variants.length && (
                  <Button
                    kind="link"
                    label={p.remove}
                    onPress={() => {
                      patch({ variants: f.variants.filter((_, i) => i !== edit) });
                      open(null);
                    }}
                  />
                )}
              </ScrollView>
              <Pressable
                accessibilityRole="button"
                disabled={!!camera}
                style={s.primary}
                onPress={finish}
              >
                <Text style={s.action}>{w.done}</Text>
              </Pressable>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      )}
    </KeyboardAvoidingView>
  );
}
const s = themedStyles(() => ({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: 14,
    paddingBottom: 10,
    gap: 8,
  },
  measure: { position: 'absolute', opacity: 0, fontSize: 16 },
  column: { gap: 8 },
  headerAction: { minHeight: 44, justifyContent: 'center', flexGrow: 1 },

  header: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 6 },
  side: { minHeight: 44, flex: 1, minWidth: 56, justifyContent: 'center' },
  title: { flexShrink: 1, fontSize: 19, fontWeight: '700', color: colors.ink },
  body: { gap: 12, paddingBottom: 12 },
  card: { padding: 14, borderRadius: 18, backgroundColor: colors.card, gap: 10 },
  section: { fontWeight: '700', fontSize: 13, color: colors.muted, textTransform: 'uppercase' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  grow: { flex: 1, minWidth: 0 },
  margin: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
  description: { flexShrink: 0, marginBottom: 4 },
  box: { gap: 4, borderWidth: 1, borderRadius: 12, borderColor: colors.line, padding: 10 },
  caption: { color: colors.muted, fontSize: 13 },
  text: { color: colors.ink, fontSize: 16 },
  input: { color: colors.ink, fontSize: 16, padding: 0, minHeight: 24, minWidth: 0, width: '100%' },
  photo: {
    width: 82,
    height: 82,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    resizeMode: 'contain',
  },
  icon: { alignItems: 'center', justifyContent: 'center', minWidth: 44, minHeight: 44 },
  pill: {
    maxWidth: '100%',
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 11,
    backgroundColor: colors.soft,
    borderRadius: 24,
    justifyContent: 'center',
  },
  variant: { paddingVertical: 8, gap: 4, borderTopWidth: 1, borderColor: colors.line },
  primary: {
    backgroundColor: colors.accent,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 54,
    padding: 10,
  },
  action: { fontSize: 16, fontWeight: '700', color: colors.onAccent },
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: 18,
    paddingBottom: 32,
    maxHeight: '90%',
    gap: 14,
  },
  handle: {
    width: 48,
    height: 5,
    borderRadius: 3,
    alignSelf: 'center',
    backgroundColor: colors.line,
  },
}));
