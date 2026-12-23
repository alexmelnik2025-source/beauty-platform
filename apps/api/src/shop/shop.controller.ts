import { photoUrl } from '../scheduling/photos.service';
import { CurrentAuth } from '../auth/decorators';
import type { AuthContext } from '../common/request-context';
import { ProductFormService } from './product-form.service';
import {
  productFormSchema,
  productFormSettingsSchema,
  stagedPhotoSchema,
  savedFormSchema,
  type ProductFormInput,
} from './product-form.schemas';
import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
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
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AppRequest, MembershipContext } from '../common/request-context';
import { photoSchema, type PhotoResponse } from '../common/system.responses';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  CurrentMembership,
  MembershipGuard,
  RequireSection,
} from '../organizations/membership.guard';
import {
  catalogProductSchema,
  catalogSearchResultSchema,
  catalogSearchSchema,
  createCatalogProductSchema,
  updateCatalogProductSchema,
  type CatalogProductResponse,
  type CatalogSearchQuery,
  type CatalogSearchResponse,
  type CreateCatalogProductInput,
  type UpdateCatalogProductInput,
} from './shop.schemas';
import { ShopService } from './shop.service';

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });

const ImageBody = () =>
  applyDecorators(
    ApiConsumes('image/jpeg', 'image/png', 'image/webp'),
    ApiBody({
      description: 'The picture itself (not a form), at most 3 MB',
      schema: { type: 'string', format: 'binary' },
    }),
  );

/**
 * Task Q3: the platform catalogue as the salon sees it in "Mój sklep" — search a card to offer,
 * make a new one. The salon's offer itself is its product (POST/PATCH …/products with
 * `catalogProductId`, `inSalonShop`, `inMarketplace`).
 */
@ApiTags('shop')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/shop/catalog')
@UseGuards(MembershipGuard)
export class ShopCatalogController {
  constructor(
    private readonly shop: ShopService,
    private readonly forms: ProductFormService,
  ) {}

  @Get('form')
  @RequireSection('manageShop')
  @ApiOperation({ summary: 'New product options and private drafts' })
  @ApiZodResponse(productFormSettingsSchema)
  settings(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
  ) {
    return this.forms.settings(m, locationId);
  }

  @Post('form')
  @RequireSection('manageShop')
  @ApiOperation({ summary: 'Save a draft or publish all variants together' })
  @ApiZodBody(productFormSchema)
  @ApiZodResponse(savedFormSchema, HttpStatus.CREATED)
  saveForm(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Body(new ZodValidationPipe(productFormSchema)) input: ProductFormInput,
  ) {
    return this.forms.save(m, auth.userId, locationId, input);
  }

  @Post('form/photos')
  @RequireSection('manageShop')
  @ApiOperation({ summary: 'Stage a private square product image' })
  @ImageBody()
  @ApiZodResponse(photoSchema, HttpStatus.CREATED)
  async stage(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Req() req: AppRequest,
  ) {
    const row = await this.forms.upload(m, locationId, req);
    return { ...row, createdAt: row.createdAt.toISOString(), url: photoUrl(row.id) };
  }

  @Get('form/photos/:photoId')
  @RequireSection('manageShop')
  @ApiOperation({ summary: 'Preview a private product photo' })
  @ApiZodResponse(stagedPhotoSchema)
  preview(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('photoId', uuid('Photo')) id: string,
  ) {
    return this.forms.preview(m, locationId, id);
  }

  @Get()
  @ApiOperation({
    summary: '"Wybierz z katalogu": cards of the platform catalogue by name, brand or EAN',
    description:
      'Task Q3. Everyone in the salon. `q` — words of the name or brand, or the code on the package (an exact EAN comes first). `offeredHere` says which product of this salon already points to the card.',
  })
  @ApiQuery({ name: 'q', required: false, type: String, example: 'pomada' })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20, minimum: 1, maximum: 50 })
  @ApiZodResponse(catalogSearchResultSchema)
  search(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Query(new ZodValidationPipe(catalogSearchSchema)) query: CatalogSearchQuery,
  ): Promise<CatalogSearchResponse> {
    if (query.q && /^\d{8,}$/.test(query.q))
      return this.forms.searchCode(m, locationId, query.q, query.limit);
    return this.shop.search(m, locationId, query);
  }

  @Post()
  @RequireSection('manageShop')
  @ApiOperation({
    summary: 'A new card in the platform catalogue',
    description:
      'Task Q3. Owners and managers. The name, brand, EAN, description and category are the same for every salon that offers the card. An EAN already in the catalogue → 409 EAN_TAKEN with the existing card’s id in `details[0].message` — offer that card instead.',
  })
  @ApiZodBody(createCatalogProductSchema)
  @ApiZodResponse(catalogProductSchema, HttpStatus.CREATED)
  create(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Body(new ZodValidationPipe(createCatalogProductSchema)) body: CreateCatalogProductInput,
  ): Promise<CatalogProductResponse> {
    return this.shop.create(m, locationId, body);
  }

  @Get(':cardId')
  @ApiOperation({ summary: 'One card of the catalogue' })
  @ApiZodResponse(catalogProductSchema)
  get(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('cardId', uuid('CatalogProduct')) cardId: string,
  ): Promise<CatalogProductResponse> {
    return this.shop.get(m, locationId, cardId);
  }

  @Patch(':cardId')
  @RequireSection('manageShop')
  @ApiOperation({
    summary: 'Change a card this salon made',
    description:
      'Task Q3. Owners and managers; only the salon that made the card, and only while no other salon offers it (403 CARD_SHARED). A card made by another salon → 404.',
  })
  @ApiZodBody(updateCatalogProductSchema)
  @ApiZodResponse(catalogProductSchema)
  update(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('cardId', uuid('CatalogProduct')) cardId: string,
    @Body(new ZodValidationPipe(updateCatalogProductSchema)) body: UpdateCatalogProductInput,
  ): Promise<CatalogProductResponse> {
    return this.shop.update(m, locationId, cardId, body);
  }

  @Put(':cardId/photo')
  @RequireSection('manageShop')
  @ApiOperation({
    summary: "Set the card's picture (replaces the old one)",
    description:
      'Task Q3 (part 2b). The salon that may change the card, or any salon offering it while the card has no picture yet; otherwise 403 CARD_SHARED. JPEG, PNG or WebP, at most 3 MB, sent as the body. The picture is public at /v1/public/photos/<id>.',
  })
  @ImageBody()
  @ApiZodResponse(photoSchema)
  setPhoto(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('cardId', uuid('CatalogProduct')) cardId: string,
    @Req() req: AppRequest,
  ): Promise<PhotoResponse> {
    return this.shop.setPhoto(m, locationId, cardId, req);
  }

  @Delete(':cardId/photo')
  @RequireSection('manageShop')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Remove the card's picture",
    description: 'Task Q3 (part 2b). Only the salon that may change the card (403 CARD_SHARED).',
  })
  removePhoto(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('cardId', uuid('CatalogProduct')) cardId: string,
  ): Promise<void> {
    return this.shop.removePhoto(m, locationId, cardId);
  }
}
