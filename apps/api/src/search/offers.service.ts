import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../common/app-exception';
import type { OffersResponse, OffersSearchInput } from './offers.schemas';

@Injectable()
export class OffersService {
  async search(_input: OffersSearchInput): Promise<OffersResponse> {
    throw new AppException(HttpStatus.NOT_IMPLEMENTED, 'NOT_READY', 'Being built');
  }
}
