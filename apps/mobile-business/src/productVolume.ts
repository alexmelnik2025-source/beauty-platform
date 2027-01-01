/** "Lotion po goleniu 100 ml" → the name and "100 ml" apart, so a narrow row keeps the name whole. */
export function splitVolume(title: string): { name: string; volume: string | null } {
  const found = title.match(/(?:^|[\s·,(–—-]+)(\d+(?:[.,]\d+)?)\s*(ml|мл|g|г)\)?$/i);
  return found?.index
    ? { name: title.slice(0, found.index).trim(), volume: `${found[1]}\u00a0${found[2]}` }
    : { name: title, volume: null };
}
