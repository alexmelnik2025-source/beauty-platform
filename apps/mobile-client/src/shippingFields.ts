import { parseEmail } from './api';
import { normalizePhone } from './phone';
import { validationField } from './errors';

export const shippingFields = [
  'name',
  'phone',
  'email',
  'street',
  'postalCode',
  'city',
  'code',
] as const;
export type ShippingField = (typeof shippingFields)[number];
export type ShippingForm = Record<ShippingField, string>;

// Match the shipping code endpoint's z.email() after parseEmail lowercases the input.
const shippingEmail =
  /^(?:[a-z0-9_'+-]+\.)*[a-z0-9_'+-]*[a-z0-9_+-]@(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/;

export function invalidShippingFields(form: ShippingForm, requireCode: boolean) {
  const text = (field: ShippingField) => (typeof form[field] === 'string' ? form[field] : '');
  const email = parseEmail(text('email'));
  const withinLimit = (field: ShippingField, limit: number) => {
    const length = text(field).trim().length;
    return length > 0 && length <= limit;
  };
  const valid = {
    name: withinLimit('name', 100),
    phone: /^\+[1-9]\d{6,14}$/.test(normalizePhone(text('phone'))),
    email: Boolean(email && email.length <= 254 && shippingEmail.test(email)),
    street: withinLimit('street', 200),
    postalCode: /^\d{2}-\d{3}$/.test(text('postalCode').trim()),
    city: withinLimit('city', 100),
    code: !requireCode || /^\d{6}$/.test(text('code')),
  };
  return shippingFields.filter((field) => !valid[field]);
}

export function shippingResponseFields(error: unknown, editable: readonly ShippingField[]) {
  return editable.filter((field) => validationField(error, [field]));
}
