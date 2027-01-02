/** N73: what may be written about a delivery, as typed; an empty field is simply left out. */
export interface DeliveryLineText {
  price?: string;
  lot?: string;
  expires?: string;
}

export interface DeliveryText {
  supplier: string;
  /** '' = the salon's own. */
  currency: string;
  rate: string;
  shipping: string;
  lines: Record<string, DeliveryLineText>;
}

export const EMPTY_DELIVERY_TEXT: DeliveryText = {
  supplier: '',
  currency: '',
  rate: '',
  shipping: '',
  lines: {},
};

/** What suppliers of a European salon usually write on the invoice. */
export const DELIVERY_CURRENCIES = ['PLN', 'EUR', 'USD', 'GBP'] as const;
export type DeliveryCurrency = (typeof DELIVERY_CURRENCIES)[number];

/** "" → null, "4,50" → 450, "1 200" → 120000; anything else → undefined. */
export function parseMoney(text: string | undefined): number | null | undefined {
  const typed = (text ?? '').trim();
  if (!typed) return null;
  const parts = /^(\d{1,6}|\d{1,3}[ \u00a0\u202f]\d{3})(?:[.,](\d{1,2}))?$/.exec(typed);
  if (!parts) return undefined;
  const value = Number(parts[1]!.replace(/\s/, '')) * 100 + Number((parts[2] ?? '').padEnd(2, '0'));
  return value <= 10_000_000 ? value : undefined;
}

/** "4,27" → 4.27; "" → null; zero, letters or more than six decimals → undefined. */
export function parseRate(text: string): number | null | undefined {
  const typed = text.trim();
  if (!typed) return null;
  if (!/^\d{1,6}(?:[.,]\d{1,6})?$/.test(typed)) return undefined;
  return Number(typed.replace(',', '.')) || undefined;
}

/** "11.2029", "11/2029" and "2029-11" mean the last day of that month; "" → null. */
export function parseExpiry(text: string | undefined): string | null | undefined {
  const typed = (text ?? '').trim();
  if (!typed) return null;
  const month = /^(\d{1,2})[./-](\d{4})$/.exec(typed) ?? null;
  const parts = month
    ? [month[2]!, month[1]!]
    : /^(\d{4})[./-](\d{1,2})(?:[./-](\d{1,2}))?$/.exec(typed)?.slice(1);
  if (!parts) return undefined;
  const [year, number] = [Number(parts[0]), Number(parts[1])];
  if (year < 2000 || year > 2100 || number < 1 || number > 12) return undefined;
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const day = parts[2] === undefined ? last : Number(parts[2]);
  if (day < 1 || day > last) return undefined;
  return `${year}-${String(number).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export interface DeliveryErrors {
  rate: boolean;
  shipping: false | 'money' | 'needsPrice';
  lines: Record<string, { price: boolean; expires: boolean }>;
}

/** The request of a delivery, and what is wrong in it. Only lines with pieces are read. */
export function deliveryRequest(
  text: DeliveryText,
  pieces: readonly { productId: string; quantity: number }[],
  salonCurrency: string,
) {
  const errors: DeliveryErrors = { rate: false, shipping: false, lines: {} };
  let priced = false;
  let wrong = false;
  const items = pieces.map(({ productId, quantity }) => {
    const line = text.lines[productId] ?? {};
    const price = parseMoney(line.price);
    const expiresOn = parseExpiry(line.expires);
    const lotCode = line.lot?.trim();
    if (price != null) priced = true;
    if (price === undefined || expiresOn === undefined) {
      wrong = true;
      errors.lines[productId] = { price: price === undefined, expires: expiresOn === undefined };
    }
    return {
      productId,
      quantity,
      ...(price != null ? { unitPriceGrosze: price } : {}),
      ...(lotCode ? { lotCode } : {}),
      ...(expiresOn ? { expiresOn } : {}),
    };
  });
  const foreign = text.currency !== '' && text.currency !== salonCurrency;
  const rate = foreign ? parseRate(text.rate) : null;
  errors.rate = rate === undefined || (foreign && priced && rate === null);
  const shipping = parseMoney(text.shipping);
  errors.shipping = shipping === undefined ? 'money' : shipping && !priced ? 'needsPrice' : false;
  const supplier = text.supplier.trim();
  return {
    items,
    extra: {
      ...(supplier ? { supplier } : {}),
      ...(foreign && priced ? { currency: text.currency as DeliveryCurrency } : {}),
      ...(foreign && priced && rate ? { exchangeRate: rate } : {}),
      ...(shipping ? { shippingGrosze: shipping } : {}),
    },
    errors,
    wrong: wrong || errors.rate || errors.shipping !== false,
  };
}
