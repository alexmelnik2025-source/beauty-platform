import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { notFound } from '../common/app-exception';
import { APP_CONFIG, type AppConfig } from '../config/config';

type PhotoKind = 'visit-photo' | 'result-photo';

/** A link for a client's example must never authorize a salon result, or vice versa. */
@Injectable()
export class PhotoLinks {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  url(kind: PhotoKind, id: string, now = Date.now()): string {
    const exp = Math.floor(now / 1000) + 3600;
    return `/v1/public/${kind}s/${id}?exp=${exp}&sig=${this.sign(kind, id, exp)}`;
  }

  verify(kind: PhotoKind, id: string, exp: string, sig: string): void {
    const expires = Number(exp);
    const expected = Buffer.from(this.sign(kind, id, expires));
    const given = Buffer.from(String(sig));
    if (
      !Number.isInteger(expires) ||
      expires * 1000 <= Date.now() ||
      expected.length !== given.length ||
      !timingSafeEqual(expected, given)
    ) {
      throw notFound('Photo');
    }
  }

  private sign(kind: PhotoKind, id: string, exp: number): string {
    return createHmac('sha256', this.config.JWT_ACCESS_SECRET)
      .update(`${kind}:${id}:${exp}`)
      .digest('hex');
  }
}
