import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../common/app-exception';
import type { SuggestionsResponse } from './offers.schemas';

@Injectable()
export class SuggestionsService {
  async suggest(_q: string): Promise<SuggestionsResponse> {
    throw new AppException(HttpStatus.NOT_IMPLEMENTED, 'NOT_READY', 'Being built');
  }
}
