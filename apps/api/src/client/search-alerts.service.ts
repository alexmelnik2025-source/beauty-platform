import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../common/app-exception';
import type { CreateSearchAlertInput } from '../search/offers.schemas';
import type { ClientAuth } from './client.service';
import type { SearchAlertResponse, SearchAlertsResponse } from './search-alerts.responses';

@Injectable()
export class SearchAlertsService {
  async list(_client: ClientAuth): Promise<SearchAlertsResponse> {
    throw new AppException(HttpStatus.NOT_IMPLEMENTED, 'NOT_READY', 'Being built');
  }
  async create(_client: ClientAuth, _input: CreateSearchAlertInput): Promise<SearchAlertResponse> {
    throw new AppException(HttpStatus.NOT_IMPLEMENTED, 'NOT_READY', 'Being built');
  }
  async cancel(_client: ClientAuth, _id: string): Promise<void> {
    throw new AppException(HttpStatus.NOT_IMPLEMENTED, 'NOT_READY', 'Being built');
  }
}
