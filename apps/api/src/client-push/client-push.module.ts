import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config';
import {
  ClientPushSender,
  DisabledClientPushSender,
  ExpoClientPushSender,
  LogClientPushSender,
  MemoryClientPushSender,
} from './client-push.sender';
import { ClientPushService } from './client-push.service';

/** Push to the client app on phones (Expo). The endpoints are in ClientModule (client sign-in). */
@Global()
@Module({
  providers: [
    ClientPushService,
    {
      provide: ClientPushSender,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): ClientPushSender => {
        switch (config.CLIENT_PUSH_TRANSPORT) {
          case 'expo':
            return new ExpoClientPushSender(config.EXPO_ACCESS_TOKEN || undefined);
          case 'memory':
            return new MemoryClientPushSender();
          case 'log':
            return new LogClientPushSender();
          default:
            return new DisabledClientPushSender();
        }
      },
    },
  ],
  exports: [ClientPushService, ClientPushSender],
})
export class ClientPushModule {}
