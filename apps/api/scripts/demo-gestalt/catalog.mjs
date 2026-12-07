// Regular PLN prices, before promotions, in the order of the four public staff profiles.
// For services with no public staff variants the demo uses the same price and time for each.
export const barbers = ['Ilian', 'Alexandr', 'Ilya', 'Nazar'];
export const services = [
  {
    name: 'Strzyżenie krótkie',
    category: 'Strzyżenie',
    prices: [120, 170, 150, 140],
    minutes: [60, 60, 60, 60],
  },
  { name: 'Broda', category: 'Broda', price: 100, duration: 40 },
  {
    name: 'Włosy i broda',
    category: 'Strzyżenie',
    prices: [150, 250, 200, 200],
    minutes: [80, 90, 80, 80],
  },
  {
    name: 'Strzyżenie długie',
    category: 'Strzyżenie',
    prices: [150, 250, 180, 180],
    minutes: [90, 90, 85, 85],
  },
  { name: 'Cieniowanie boków', category: 'Strzyżenie', price: 100, duration: 40 },
  { name: 'Włosy i broda z tonowaniem', category: 'Koloryzacja', price: 350, duration: 110 },
  { name: 'Trwała ondulacja', category: 'Stylizacja', price: 500, duration: 150 },
  { name: 'Tonowanie włosów', category: 'Koloryzacja', price: 150, duration: 50 },
  { name: 'Koloryzacja blond', category: 'Koloryzacja', price: 700, duration: 240 },
  { name: 'Stylizacja', category: 'Stylizacja', price: 20, duration: 15 },
  { name: 'Strzyżenie damskie', category: 'Strzyżenie', price: 200, duration: 90 },
];

export function terms(service, staffIndex) {
  return {
    priceGrosze: 100 * (service.prices?.[staffIndex] ?? service.price),
    durationMinutes: service.minutes?.[staffIndex] ?? service.duration,
  };
}

// Fictional inventory. Amounts in grosze, including non-round prices for the till check.
export const products = [
  ['Pasta matowa', 3995, 40],
  ['Olejek do brody', 4490, 38],
  ['Wosk do wąsów', 2899, 36],
  ['Puder do włosów', 3290, 42],
  ['Szampon do brody', 4990, 44],
  ['Grzebień kieszonkowy', 2490, 48],
];
