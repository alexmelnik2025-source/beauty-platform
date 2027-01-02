import {
  Body,
  Query,
  applyDecorators,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentAuth, Public } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import {
  ownPortfolioSchema,
  teamPortfolioSchema,
  profileSchema,
  portfolioQuery,
  photoOrder,
} from './profile-photos.schemas';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { AppRequest, AuthContext, MembershipContext } from '../common/request-context';
import { photoListSchema, photoSchema } from '../common/system.responses';
import {
  CurrentMembership,
  MembershipGuard,
  RequireSection,
} from '../organizations/membership.guard';
import { MAX_SALON_PHOTOS, PhotosService, type PhotoResponse } from './photos.service';

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });

const pictureQuery = z.object({
  copy: z.enum(['small', 'before']).optional(),
  exp: z.string().max(20).optional(),
  sig: z.string().max(100).optional(),
});
const CACHE = {
  year: 'public, max-age=31536000, immutable',
  minutes: 'public, max-age=300',
  none: 'private, no-store',
} as const;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const ImageBody = () =>
  applyDecorators(
    ApiConsumes(...IMAGE_TYPES),
    ApiBody({
      description: 'The picture itself (not a form), at most 3 MB',
      schema: { type: 'string', format: 'binary' },
    }),
  );

@ApiTags('photos')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/photos')
@UseGuards(MembershipGuard)
export class LocationPhotosController {
  constructor(private readonly photos: PhotosService) {}

  @Get('profile')
  @ApiZodResponse(profileSchema)
  profile(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) loc: string,
  ) {
    return this.photos.profile(m, loc);
  }

  @Put('order')
  @HttpCode(204)
  @ApiZodBody(photoOrder)
  order(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) loc: string,
    @Body(new ZodValidationPipe(photoOrder)) body: { ids: string[] },
  ) {
    return this.photos.order(m, loc, body.ids);
  }

  @Put('services/:serviceId')
  @HttpCode(204)
  @ImageBody()
  service(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) loc: string,
    @Param('serviceId', uuid('Service')) id: string,
    @Req() req: AppRequest,
  ) {
    return this.photos.serviceImage(m, loc, id, req);
  }

  @Delete('services/:serviceId')
  @HttpCode(204)
  removeService(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) loc: string,
    @Param('serviceId', uuid('Service')) id: string,
  ) {
    return this.photos.serviceImage(m, loc, id);
  }

  @Get('portfolio')
  @ApiOperation({ summary: 'Works of every specialist of the salon' })
  @ApiZodResponse(teamPortfolioSchema)
  teamPortfolio(
    @CurrentMembership() m: MembershipContext,
    @CurrentAuth() auth: AuthContext,
    @Param('locationId', uuid('Location')) loc: string,
  ) {
    return this.photos.teamPortfolio(m, auth.userId, loc);
  }

  @Get('portfolio/:staffId')
  @ApiZodResponse(ownPortfolioSchema)
  portfolio(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) loc: string,
    @Param('staffId', uuid('Staff')) id: string,
  ) {
    return this.photos.portfolio(m, loc, id);
  }

  @Post('portfolio/:staffId')
  @ImageBody()
  @HttpCode(204)
  @ApiQuery({ name: 'serviceId', type: String })
  @ApiQuery({ name: 'caption', type: String })
  addWork(
    @CurrentMembership() m: MembershipContext,
    @CurrentAuth() auth: AuthContext,
    @Param('locationId', uuid('Location')) loc: string,
    @Param('staffId', uuid('Staff')) id: string,
    @Query(new ZodValidationPipe(portfolioQuery)) fields: { caption: string; serviceId: string },
    @Req() req: AppRequest,
  ) {
    return this.photos.editPortfolio(m, auth.userId, loc, id, { ...fields, req });
  }

  @Delete('portfolio/:staffId/:photoId')
  @HttpCode(204)
  removeWork(
    @CurrentMembership() m: MembershipContext,
    @CurrentAuth() auth: AuthContext,
    @Param('locationId', uuid('Location')) loc: string,
    @Param('staffId', uuid('Staff')) id: string,
    @Param('photoId', uuid('Photo')) photoId: string,
  ) {
    return this.photos.editPortfolio(m, auth.userId, loc, id, { remove: photoId });
  }

  @Get()
  @ApiOperation({ summary: 'Salon photos for the booking page, cover first' })
  @ApiZodResponse(photoListSchema)
  list(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
  ): Promise<PhotoResponse[]> {
    return this.photos.listSalonPhotos(m, locationId);
  }

  @Put('drinks/:drinkId')
  @RequireSection('manageSettings')
  @ApiConsumes('image/jpeg', 'image/webp')
  @ApiBody({
    schema: { type: 'string', format: 'binary' },
    description: 'JPEG or WebP, up to 2 MiB. Center cropped to 256 × 256.',
  })
  @ApiOperation({ summary: 'Set the drink photo' })
  @ApiZodResponse(photoSchema)
  setDrink(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('drinkId', uuid('Drink')) drinkId: string,
    @Req() req: AppRequest,
  ) {
    return this.photos.drinkPhoto(m, locationId, drinkId, req);
  }

  @Delete('drinks/:drinkId')
  @RequireSection('manageSettings')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove the drink photo' })
  removeDrink(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('drinkId', uuid('Drink')) drinkId: string,
  ) {
    return this.photos.drinkPhoto(m, locationId, drinkId);
  }

  @Post()
  @RequireSection('manageSettings')
  @ApiOperation({ summary: `Add a salon photo (JPEG, PNG or WebP; at most ${MAX_SALON_PHOTOS})` })
  @ImageBody()
  @ApiZodResponse(photoSchema, HttpStatus.CREATED)
  add(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Req() req: AppRequest,
  ): Promise<PhotoResponse> {
    return this.photos.addSalonPhoto(m, auth.userId, locationId, req);
  }

  @Delete(':photoId')
  @RequireSection('manageSettings')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove a salon photo' })
  remove(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('photoId', uuid('Photo')) photoId: string,
  ): Promise<void> {
    return this.photos.removeSalonPhoto(m, auth.userId, locationId, photoId);
  }
}

@ApiTags('photos')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/staff/:staffId/photo')
@UseGuards(MembershipGuard)
export class StaffPhotoController {
  constructor(private readonly photos: PhotosService) {}

  @Put()
  @RequireSection('manageTeam')
  @ApiOperation({ summary: "Set the staff member's photo (replaces the old one)" })
  @ImageBody()
  @ApiZodResponse(photoSchema)
  set(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('staffId', uuid('Staff member')) staffId: string,
    @Req() req: AppRequest,
  ): Promise<PhotoResponse> {
    return this.photos.setStaffPhoto(m, auth.userId, locationId, staffId, req);
  }

  @Delete()
  @RequireSection('manageTeam')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Remove the staff member's photo" })
  remove(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('staffId', uuid('Staff member')) staffId: string,
  ): Promise<void> {
    return this.photos.removeStaffPhoto(m, auth.userId, locationId, staffId);
  }
}

/** The pictures themselves, for <img> on the booking page, in the client app and the cabinet. */
@ApiTags('public')
@Public()
@Controller('public/photos')
export class PublicPhotosController {
  constructor(
    private readonly photos: PhotosService,
    private readonly limiter: RateLimiterService,
  ) {}

  @Get(':photoId')
  @ApiOperation({
    summary: 'A salon or staff photo',
    description:
      'A new photo always gets a new link, so browsers may keep it for a year; works of ' +
      'specialists only for minutes, because their client may take the consent back.',
  })
  @ApiQuery({ name: 'copy', required: false, enum: ['small', 'before'] })
  @ApiQuery({ name: 'exp', required: false, type: String })
  @ApiQuery({ name: 'sig', required: false, type: String })
  async get(
    @Req() req: AppRequest,
    @Param('photoId', uuid('Photo')) photoId: string,
    @Query(new ZodValidationPipe(pictureQuery)) query: z.infer<typeof pictureQuery>,
    @Res() res: Response,
  ): Promise<void> {
    this.limiter.hit(`public:photo:ip:${req.ip}`, 1200, 60_000);
    const photo = await this.photos.file(photoId, query);
    res.setHeader('Content-Type', photo.contentType);
    res.setHeader('Cache-Control', CACHE[photo.cache]);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.end(Buffer.from(photo.data));
  }
}
