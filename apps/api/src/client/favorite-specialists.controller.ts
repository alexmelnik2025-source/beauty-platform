import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { ApiZodResponse } from '../common/openapi';
import { ClientGuard, CurrentClient } from './client-auth';
import type { ClientAuth } from './client.service';
import {
  favoriteSpecialistsSchema,
  type FavoriteSpecialistsResponse,
} from './favorite-specialists.responses';
import { FavoriteSpecialistsService } from './favorite-specialists.service';

const idPipe = new ParseUUIDPipe({ exceptionFactory: () => notFound('Specialist') });

/** Favourite specialists, also before any visit. The heart itself sends nothing. */
@ApiTags('client app')
@Public()
@UseGuards(ClientGuard)
@ApiBearerAuth()
@Controller('client/favorite-specialists')
export class FavoriteSpecialistsController {
  constructor(private readonly favorites: FavoriteSpecialistsService) {}

  @Get()
  @ApiOperation({
    summary: 'My favourite specialists with their nearest free time',
    description:
      'Newest first. bookable=false: the specialist no longer takes bookings in this salon; where ' +
      'they work now is never said. "Notify me" goes through POST /client/waitlist/locations/:slug.',
  })
  @ApiZodResponse(favoriteSpecialistsSchema)
  list(@CurrentClient() client: ClientAuth): Promise<FavoriteSpecialistsResponse> {
    return this.favorites.list(client);
  }

  @Put(':staffId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Add a specialist to my favourites',
    description:
      'Idempotent. 404 when the specialist takes no online bookings; 409 TOO_MANY_FAVORITES over 100.',
  })
  add(@CurrentClient() client: ClientAuth, @Param('staffId', idPipe) id: string): Promise<void> {
    return this.favorites.add(client, id);
  }

  @Delete(':staffId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove a specialist from my favourites (no error if not there)' })
  remove(@CurrentClient() client: ClientAuth, @Param('staffId', idPipe) id: string): Promise<void> {
    return this.favorites.remove(client, id);
  }
}
