import { Global, Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { AuditService } from './audit.service';
import { RateLimiterService } from './rate-limiter.service';
import { textInputMiddleware } from './text-input.middleware';

@Global()
@Module({
  providers: [RateLimiterService, AuditService],
  exports: [RateLimiterService, AuditService],
})
export class CommonModule implements NestModule {
  // Here rather than in configureApp: a module's middleware runs after the body is read.
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(textInputMiddleware).forRoutes('*path');
  }
}
