/** N72: what each line of a delivery cost the salon, in hundredths of the salon's currency. */
export interface PricedLine {
  quantity: number;
  /** One piece as on the supplier's invoice, without VAT; null = not written. */
  unitPriceGrosze: number | null;
}

const MICRO = 1_000_000n;

/** Shares `total` by `weights`; the cents that do not divide go to the largest remainders. */
function share(total: bigint, weights: bigint[]): bigint[] {
  const all = weights.reduce((sum, w) => sum + w, 0n);
  if (all === 0n) return weights.map(() => 0n);
  const parts = weights.map((w) => (total * w) / all);
  const left = Number(total - parts.reduce((sum, p) => sum + p, 0n));
  weights
    .map((w, i) => ({ i, rest: (total * w) % all }))
    .sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1))
    .slice(0, left)
    .forEach(({ i }) => (parts[i]! += 1n));
  return parts;
}

/**
 * The price of the pieces and their part of the transport (the same for every piece), converted
 * with the written rate. The lines always add up to the whole converted delivery. A line without
 * a price stays null and takes no part of the transport.
 */
export function landedCosts(
  lines: readonly PricedLine[],
  shippingGrosze: number,
  /** Salon currency for one unit of the delivery's currency; 1 when they are the same. */
  rate: number,
): (number | null)[] {
  const priced = lines.map((line) => line.unitPriceGrosze !== null);
  const pieces = lines.map((line, i) => (priced[i] ? BigInt(line.quantity) : 0n));
  const shipping = share(BigInt(shippingGrosze), pieces);
  const own = lines.map(
    (line, i) => pieces[i]! * BigInt(line.unitPriceGrosze ?? 0) + (priced[i] ? shipping[i]! : 0n),
  );
  const micro = BigInt(Math.round(rate * Number(MICRO)));
  const whole = own.reduce((sum, n) => sum + n, 0n) * micro;
  const converted = share((whole + MICRO / 2n) / MICRO, own);
  return converted.map((cost, i) => (priced[i] ? Number(cost) : null));
}
