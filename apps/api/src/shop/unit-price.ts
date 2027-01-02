/** Only a single, unambiguous net weight or volume from the approved label. */
export function pricePer100(priceGrosze: number, nominalContent: string) {
  const match = /^(\d+)(?:[.,](\d+))?\s*(ml|g|l|kg)$/i.exec(nominalContent.trim());
  if (!match || !Number.isSafeInteger(priceGrosze) || priceGrosze < 0) return;
  const [, whole, fraction = '', measure] = match;
  const unit = measure!.toLowerCase();
  const amount = BigInt(whole + fraction) * (unit === 'l' || unit === 'kg' ? 1000n : 1n);
  if (!amount) return;

  // Round once, half up, in hundredths of the offer currency.
  const numerator = BigInt(priceGrosze) * 100n * 10n ** BigInt(fraction.length);
  const rounded = Number((numerator + amount / 2n) / amount);
  if (!Number.isSafeInteger(rounded)) return;
  return { priceGrosze: rounded, unit: unit.endsWith('l') ? ('ml' as const) : ('g' as const) };
}
