'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { ClientContact, components, PublicSalonProducts } from '@beauty/api-client';
import { checkoutCopy } from '@beauty/api-client/checkout';
import { CheckoutInfo } from '../shop/CheckoutInfo';
import { api, ApiError, newIdempotencyKey } from '@/lib/api';
import { errorText, fill, LOCALE_TAGS, useI18n } from '@/lib/i18n';
import { normalizePhone } from '@/lib/phone';
import { formatPrice } from '@/lib/time';
import { masterPicksWords } from '../shop/masterPicksWords';
import { FieldError } from '../ui';

type Order = components['schemas']['ShippingOrder'];
type Product = Pick<
  PublicSalonProducts['products'][number],
  'id' | 'priceGrosze' | 'name' | 'checkoutSeller'
>;
const empty = { name: '', phone: '', email: '', street: '', postalCode: '', city: '', code: '' };
type Field = keyof typeof empty;
const fields = Object.keys(empty) as Field[];
const autoComplete = {
  name: 'name',
  phone: 'tel',
  email: 'email',
  street: 'street-address',
  postalCode: 'postal-code',
  city: 'address-level2',
  code: 'one-time-code',
};

export function ProductDelivery({
  slug,
  product,
  catalog,
  deliveryOnly = false,
  children,
}: {
  slug: string;
  product: Product;
  catalog: PublicSalonProducts;
  deliveryOnly?: boolean;
  children?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const s = t.delivery;
  const [courier, setCourier] = useState(false);
  const [order, setOrder] = useState<Order | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();
  const money = (amount: number) => formatPrice(amount, catalog.currency, LOCALE_TAGS[locale]);
  const threshold = catalog.freeShippingFromGrosze;
  const fee =
    threshold != null && product.priceGrosze >= threshold ? 0 : (catalog.shippingPriceGrosze ?? 0);
  if (order)
    return (
      <div role="status">
        <h3>{s.done}</h3>
        <p>
          {product.name} · {formatPrice(order.totalGrosze, order.currency, LOCALE_TAGS[locale])}
        </p>
        <p>{s.emailStatus}</p>
      </div>
    );
  return (
    <div className="stack">
      {!deliveryOnly && (
        <fieldset className="stack" disabled={busy}>
          <legend>{s.method}</legend>
          <label>
            <input type="radio" name={id} checked={!courier} onChange={() => setCourier(false)} />{' '}
            {s.pickup}
          </label>
          <label>
            <input type="radio" name={id} checked={courier} onChange={() => setCourier(true)} />{' '}
            {fill(s.courier, { price: money(fee) })}
          </label>
        </fieldset>
      )}
      {threshold != null && (
        <p className="small muted">{fill(s.free, { price: money(threshold) })}</p>
      )}
      {deliveryOnly || courier ? (
        <>
          {catalog.shippingNote && <p>{catalog.shippingNote}</p>}
          <DeliveryForm
            slug={slug}
            product={product}
            fee={fee}
            money={money}
            onDone={setOrder}
            busy={busy}
            setBusy={setBusy}
          />
        </>
      ) : (
        children
      )}
    </div>
  );
}

function DeliveryForm({
  slug,
  product,
  fee,
  money,
  onDone,
  busy,
  setBusy,
}: {
  slug: string;
  product: Product;
  fee: number;
  money: (amount: number) => string;
  onDone: (order: Order) => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
}) {
  const { t, locale } = useI18n();
  const productId = product.id;
  const s = t.delivery,
    b = t.booking;
  const [form, setForm] = useState(empty);
  const [signed, setSigned] = useState<boolean | null>(null);
  const [attempt, retry] = useState(0);
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState('');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const lock = useRef(false);
  const submission = useRef<{ payload: string; key: string } | null>(null);
  const id = useId();
  const labels = {
    name: b.name,
    email: b.email,
    phone: b.phone,
    street: s.street,
    postalCode: s.postalCode,
    city: s.city,
    code: b.codeTitle,
  };
  const hints = {
    name: b.nameInvalid,
    email: b.emailInvalid,
    phone: b.phoneInvalid,
    street: s.invalid,
    postalCode: s.postalCode,
    city: s.invalid,
    code: b.codeIncomplete,
  };
  useEffect(() => {
    let live = true;
    setFailure('');
    async function load() {
      const contact = await api<ClientContact>('/v1/client/me/contact', { auth: false });
      const { orders } = await api<{ orders: Order[] }>('/v1/client/shop/orders', { auth: false });
      if (!live) return;
      // A pickup has no address, and its name may be only the order's number.
      const last = orders.find((o) => !o.pickupAt);
      setForm({
        ...empty,
        email: contact.email,
        name: last?.name ?? contact.name ?? '',
        phone: last?.phone ?? contact.phone ?? '',
        street: last?.street ?? '',
        city: last?.city ?? '',
        postalCode: last?.postalCode ?? '',
      });
      setSigned(true);
    }
    load().catch((e) => {
      if (!live) return;
      if (e instanceof ApiError && e.status === 401) setSigned(false);
      else setFailure(errorText(t, e));
    });
    return () => {
      live = false;
    };
  }, [attempt, t]);
  async function submit(resend = false) {
    if (lock.current || signed === null) return;
    const sendCode = !signed && (!sent || resend);
    const email = form.email.trim(),
      phone = normalizePhone(form.phone);
    const invalid: Partial<Record<Field, string>> = {};
    if (!form.name.trim() || form.name.trim().length > 100) invalid.name = hints.name;
    if (!/^\+[1-9]\d{6,14}$/.test(phone)) invalid.phone = hints.phone;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
      invalid.email = hints.email;
    if (!form.street.trim() || form.street.trim().length > 200) invalid.street = hints.street;
    if (!/^\d{2}-\d{3}$/.test(form.postalCode.trim())) invalid.postalCode = hints.postalCode;
    if (!form.city.trim() || form.city.trim().length > 100) invalid.city = hints.city;
    if (!signed && !sendCode && !/^\d{6}$/.test(form.code)) invalid.code = hints.code;
    setErrors(invalid);
    setFailure('');
    if (Object.keys(invalid).length) return;
    lock.current = true;
    setBusy(true);
    const path = '/locations/' + encodeURIComponent(slug) + '/shop/orders';
    try {
      if (sendCode) {
        await api('/v1/public' + path + '/code', {
          method: 'POST',
          auth: false,
          body: { email, locale },
        });
        setSent(true);
        setForm((old) => ({ ...old, code: '' }));
      } else {
        const body = {
          name: form.name.trim(),
          phone,
          street: form.street.trim(),
          postalCode: form.postalCode.trim(),
          city: form.city.trim(),
          country: 'PL',
          locale,
          expectedShippingGrosze: fee,
          items: [{ productId: product.id, quantity: 1, expectedPriceGrosze: product.priceGrosze }],
          ...(!signed && { email, code: form.code }),
        };
        const endpoint = (signed ? '/v1/client' : '/v1/public') + path;
        const payload = JSON.stringify([endpoint, body]);
        if (submission.current?.payload !== payload)
          submission.current = { payload, key: newIdempotencyKey() };
        onDone(
          await api<Order>(endpoint, {
            auth: false,
            method: 'POST',
            body,
            idempotencyKey: submission.current.key,
          }),
        );
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === 'PRICE_CHANGED') {
        const changes = Array.isArray(e.details)
          ? e.details.flatMap((change) => {
              if (
                !Number.isSafeInteger(change?.oldPriceGrosze) ||
                !Number.isSafeInteger(change?.newPriceGrosze)
              )
                return [];
              const label = change.path === 'expectedShippingGrosze' ? s.fee : product.name;
              return [
                label + ' · ' + money(change.oldPriceGrosze) + ' → ' + money(change.newPriceGrosze),
              ];
            })
          : [];
        setFailure([masterPicksWords[locale].changed, ...changes].join(' '));
        return;
      }
      const issues: Partial<Record<Field, string>> = {};
      if (e instanceof ApiError && Array.isArray(e.details))
        for (const issue of e.details) {
          if (fields.includes(issue?.path)) {
            const field = issue.path as Field;
            issues[field] = hints[field];
          }
        }
      if (e instanceof ApiError && e.code === 'INVALID_CODE') issues.code = errorText(t, e);
      if (Object.keys(issues).length) setErrors(issues);
      else setFailure(errorText(t, e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (signed === null)
    return failure ? (
      <div role="alert">
        {failure}
        <button type="button" className="btn" onClick={() => retry((n) => n + 1)}>
          {t.common.retry}
        </button>
      </div>
    ) : (
      <p>{t.common.loading}</p>
    );
  return (
    <form
      className="stack"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {fields
        .filter((f) => f !== 'code' || sent)
        .map((f) => (
          <div className="field" key={f}>
            <label htmlFor={id + f}>{labels[f]}</label>
            <input
              className="input"
              id={id + f}
              autoComplete={autoComplete[f]}
              type={f === 'email' ? 'email' : f === 'phone' ? 'tel' : 'text'}
              inputMode={f === 'code' ? 'numeric' : undefined}
              disabled={busy}
              readOnly={signed && f === 'email'}
              value={form[f]}
              aria-invalid={Boolean(errors[f])}
              aria-describedby={errors[f] ? id + f + '-error' : undefined}
              onChange={(e) => {
                const value = e.target.value;
                setForm((old) => ({ ...old, ...(f === 'email' && { code: '' }), [f]: value }));
                if (f === 'email') setSent(false);
                setErrors((old) => ({ ...old, [f]: undefined }));
                setFailure('');
              }}
            />
            <FieldError id={id + f + '-error'} text={errors[f]} />
          </div>
        ))}
      <p>{s.country}</p>
      <strong>
        {fill(s.total, {
          product: money(product.priceGrosze),
          fee: money(fee),
          total: money(product.priceGrosze + fee),
        })}
      </strong>
      {sent && <p>{fill(b.codeLead, { email: form.email })}</p>}
      {failure && <p role="alert">{failure}</p>}
      <CheckoutInfo items={[product]} />
      <button type="submit" className="btn" disabled={busy}>
        {signed || sent ? checkoutCopy[locale].order : b.sendCode}
      </button>
      {sent && (
        <button
          type="button"
          className="btn btn--quiet"
          disabled={busy}
          onClick={() => void submit(true)}
        >
          {b.resend}
        </button>
      )}
    </form>
  );
}
