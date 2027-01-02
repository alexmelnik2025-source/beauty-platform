import { NextResponse, type NextRequest } from 'next/server';
import { pickLocale } from '@/lib/i18n/languages';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const locale = pickLocale(request.headers.get('accept-language'));
  return NextResponse.redirect(
    new URL('/' + locale + '/order/' + encodeURIComponent(token), request.url),
  );
}
