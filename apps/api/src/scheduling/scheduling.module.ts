import { StaffCalendarLinkController } from './staff-calendar-link';
import { PromoCodesController } from './promo-codes.controller';
import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { OffersController } from '../search/offers.controller';
import { EmptySearchesService } from '../search/empty-searches.service';
import { OffersService } from '../search/offers.service';
import { PeopleService } from '../search/people.service';
import { SuggestionsService } from '../search/suggestions.service';
import { VocabularyService } from '../search/vocabulary.service';
import {
  PublicInvibController,
  SalonInvibController,
  VisitInvibController,
} from '../invib/invib.controller';
import { InvibService } from '../invib/invib.service';
import { AvailabilityService } from './availability.service';
import { CatalogService } from './catalog.service';
import { HappyHoursController } from './happy-hours.controller';
import { HappyHoursService } from './happy-hours';
import {
  LocationPhotosController,
  PublicPhotosController,
  StaffPhotoController,
} from './photos.controller';
import { PhotosService } from './photos.service';
import { PublicLocationsController } from './public.controller';
import { PublicDirectoryController } from './public-directory.controller';
import { SalonTimesService } from './salon-times.service';
import { ScheduleService } from './schedule.service';
import { StaffPricesController } from './staff-prices.controller';
import { StaffPricesService } from './staff-prices';
import {
  AvailabilityController,
  ServiceCategoriesController,
  ServicesController,
  StaffController,
} from './scheduling.controller';

@Module({
  imports: [OrganizationsModule],
  controllers: [
    ServiceCategoriesController,
    ServicesController,
    StaffController,
    StaffCalendarLinkController,
    AvailabilityController,
    PublicLocationsController,
    PublicDirectoryController,
    OffersController,
    LocationPhotosController,
    StaffPhotoController,
    PublicPhotosController,
    PublicInvibController,
    VisitInvibController,
    SalonInvibController,
    HappyHoursController,
    PromoCodesController,
    StaffPricesController,
  ],
  providers: [
    CatalogService,
    ScheduleService,
    AvailabilityService,
    PhotosService,
    InvibService,
    HappyHoursService,
    SalonTimesService,
    StaffPricesService,
    EmptySearchesService,
    OffersService,
    PeopleService,
    VocabularyService,
    SuggestionsService,
  ],
  exports: [AvailabilityService, HappyHoursService, OffersService, PeopleService, InvibService],
})
export class SchedulingModule {}
