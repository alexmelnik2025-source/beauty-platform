import {
  applyDecorators,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentAuth } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AuthContext } from '../common/request-context';
import {
  notificationListSchema,
  notificationsMarkedSchema,
  openVisitsSchema,
  unreadCountSchema,
  type OpenVisitsResponse,
} from '../common/system.responses';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  listNotificationsSchema,
  markReadSchema,
  notificationFilterSchema,
  NotificationsService,
  openVisitsQuerySchema,
  type ListNotificationsQuery,
  type MarkReadInput,
  type NotificationFilter,
  type NotificationResponse,
  type OpenVisitsQuery,
} from './notifications.service';

const ApiNotificationFilters = () =>
  applyDecorators(
    ApiQuery({ name: 'organizationId', required: false, type: String, format: 'uuid' }),
    ApiQuery({
      name: 'locationId',
      required: false,
      type: String,
      format: 'uuid',
      description:
        'Only the news of this salon, as the salon app lists them: without visits.unclosed (see open-visits) and without summary.morning of past days',
    }),
  );

@ApiTags('me')
@ApiBearerAuth()
@Controller('me/notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({
    summary: 'My notifications: new, cancelled and moved appointments (newest first)',
  })
  @ApiNotificationFilters()
  @ApiQuery({ name: 'unreadOnly', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({
    name: 'before',
    required: false,
    description: 'Id of the last item of the previous page',
  })
  @ApiZodResponse(notificationListSchema)
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(listNotificationsSchema)) query: ListNotificationsQuery,
  ): Promise<NotificationResponse[]> {
    return this.notifications.list(auth.userId, query);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Number for the bell badge' })
  @ApiNotificationFilters()
  @ApiZodResponse(unreadCountSchema)
  unread(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(notificationFilterSchema)) query: NotificationFilter,
  ): Promise<{ unread: number }> {
    return this.notifications.unreadCount(auth.userId, query);
  }

  @Get('open-visits')
  @ApiOperation({
    summary: 'Visits of my visits.unclosed reminders in one salon that are still not closed',
    description:
      'The days I was reminded of, as they are now: owners and managers of the salon see all its open visits, a specialist only their own. Never client contacts.',
  })
  @ApiQuery({ name: 'locationId', required: true })
  @ApiQuery({ name: 'limit', required: false })
  @ApiZodResponse(openVisitsSchema)
  openVisits(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(openVisitsQuerySchema)) query: OpenVisitsQuery,
  ): Promise<OpenVisitsResponse> {
    return this.notifications.openVisits(auth.userId, query);
  }

  @Post('read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark as read: {"ids": [...]} or {"all": true}' })
  @ApiNotificationFilters()
  @ApiZodBody(markReadSchema)
  @ApiZodResponse(notificationsMarkedSchema)
  markRead(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(notificationFilterSchema)) query: NotificationFilter,
    @Body(new ZodValidationPipe(markReadSchema)) body: MarkReadInput,
  ): Promise<{ updated: number }> {
    for (const key of ['organizationId', 'locationId'] as const) {
      if (query[key] && body[key] && query[key].toLowerCase() !== body[key].toLowerCase())
        throw notFound('Location');
    }
    return this.notifications.markRead(auth.userId, { ...query, ...body });
  }
}
