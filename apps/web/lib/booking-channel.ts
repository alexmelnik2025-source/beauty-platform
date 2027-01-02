/**
 * Task Q2: where a client booking on the salon's page came from, for the salon's "Skąd przyszli".
 *
 * The utm_source of the link wins (the salon's QR code carries "qr", a bio link may carry
 * "instagram"); then "embed" in the window on the salon's own site; then "catalogue" when the
 * client came from one of our own pages (the catalogue, the home page, "My visits"); "web"
 * otherwise. With the QR code of a specialist (?utm_source=qr&staff=…) also whose code it was.
 *
 * `code` names the specialist whose code it was when the client books with somebody else: the page
 * of a specialist who left offers the others. That page is where the link led, not where the
 * client came from, so it is never the "catalogue" by itself.
 *
 * Never "app": that channel means the client app, and only visits booked there earn loyalty
 * stamps and points (owner's rule 30.11.2026), so a link with ?utm_source=app counts as "web".
 */
export function bookingChannel(
  search: string,
  referrer: string,
  origin: string,
): { channel: string; channelStaffId?: string } {
  const params = new URLSearchParams(search);
  const source = (params.get('utm_source') ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 40);
  if (source === 'app') return { channel: 'web' };
  if (source) {
    const staff = params.get('code') ?? params.get('staff') ?? '';
    return source === 'qr' && /^[0-9a-f-]{36}$/i.test(staff)
      ? { channel: 'qr', channelStaffId: staff }
      : { channel: source };
  }
  if (params.get('embed') === '1') return { channel: 'embed' };
  if (referrer && origin && referrer.startsWith(`${origin}/`)) {
    const path = referrer.slice(origin.length).split(/[?#]/)[0]!;
    if (!/^\/[a-z]{2}\/b\/[^/]+\/[^/]+$/.test(path)) return { channel: 'catalogue' };
  }
  return { channel: 'web' };
}
