import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../common/app-exception';
import type { ClientAuth } from './client.service';
import type { FavoriteSpecialistsResponse } from './favorite-specialists.responses';

@Injectable()
export class FavoriteSpecialistsService {
  async list(_client: ClientAuth): Promise<FavoriteSpecialistsResponse> {
    throw new AppException(HttpStatus.NOT_IMPLEMENTED, 'NOT_READY', 'Being built');
  }
  async add(_client: ClientAuth, _staffId: string): Promise<void> {
    throw new AppException(HttpStatus.NOT_IMPLEMENTED, 'NOT_READY', 'Being built');
  }
  async remove(_client: ClientAuth, _staffId: string): Promise<void> {
    throw new AppException(HttpStatus.NOT_IMPLEMENTED, 'NOT_READY', 'Being built');
  }
}
