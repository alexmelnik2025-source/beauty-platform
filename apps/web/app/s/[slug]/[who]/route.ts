import { NextResponse, type NextRequest } from 'next/server';
import { pickLocale } from '@/lib/i18n/languages';

/**
 * A specialist's short link for their Instagram or business card: /s/{salon}/{specialist}. Opens
 * their page in the visitor's language. A visit booked from it counts as coming from this
 * specialist's code, like the link with ?staff=… did, unless the link says another source.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; who: string }> },
) {
  const { slug, who } = await params;
  const salon = slug.toLowerCase();
  const person = who.toLowerCase();
  if (!/^[a-z0-9-]{1,80}$/.test(salon) || !/^[a-z0-9-]{1,80}$/.test(person)) {
    return new NextResponse('Not found', { status: 404 });
  }
  const locale = pickLocale(request.headers.get('accept-language'));
  const target = new URL(`/${locale}/b/${salon}/${person}`, request.url);
  target.search = request.nextUrl.search;
  if (!target.searchParams.get('utm_source')) target.searchParams.set('utm_source', 'qr');
  return NextResponse.redirect(target, 307);
}
