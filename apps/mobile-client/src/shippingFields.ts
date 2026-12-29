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
  const email = parseEmail(form.email);
  const valid = {
    name: Boolean(form.name.trim()) && form.name.trim().length <= 100,
    phone: /^\+[1-9]\d{6,14}$/.test(normalizePhone(form.phone)),
    email: Boolean(email && email.length <= 254 && shippingEmail.test(email)),
    street: Boolean(form.street.trim()) && form.street.trim().length <= 200,
    postalCode: /^\d{2}-\d{3}$/.test(form.postalCode.trim()),
    city: Boolean(form.city.trim()) && form.city.trim().length <= 100,
    code: !requireCode || /^\d{6}$/.test(form.code),
  };
  return shippingFields.filter((field) => !valid[field]);
}

export function shippingResponseFields(error: unknown, editable: readonly ShippingField[]) {
  return editable.filter((field) => validationField(error, [field]));
}
