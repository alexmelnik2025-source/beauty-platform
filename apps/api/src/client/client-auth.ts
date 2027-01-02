import {
  CallHandler,
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { catchError, type Observable } from 'rxjs';
import type { AppRequest } from '../common/request-context';
import { CLIENT_COOKIE, notSignedIn } from './client-session';
import { ClientService, type ClientAuth } from './client.service';

export { clearClientCookie, CLIENT_COOKIE, setClientCookie } from './client-session';

type ClientRequest = AppRequest & { client?: ClientAuth };

/** Web: the httpOnly cookie. Mobile: `Authorization: Bearer <token>`. */
export function readClientToken(req: Request): string | undefined {
  const [scheme, bearer] = (req.header('authorization') ?? '').split(' ');
  if (scheme === 'Bearer' && bearer) return bearer;
  const header = req.header('cookie');
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === CLIENT_COOKIE) {
      // Task 616: a mangled cookie (e.g. `%` on its own) is "not signed in", not a 500.
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** Requires a signed-in client of the "My visits" app (separate from salon accounts). */
@Injectable()
export class ClientGuard implements CanActivate {
  constructor(private readonly clients: ClientService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ClientRequest>();
    const token = readClientToken(request);
    const auth = token ? await this.clients.authenticate(token) : null;
    if (!auth) {
      throw notSignedIn();
    }
    request.client = auth;
    return true;
  }
}

/** A request let in just before the account was deleted fails somewhere: say "sign in again". */
@Injectable()
export class DeletedClientInterceptor implements NestInterceptor {
  constructor(private readonly clients: ClientService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const { client } = context.switchToHttp().getRequest<ClientRequest>();
    // Without the guard `client` is Node's own socket.
    if (!client?.personId) return next.handle();
    return next.handle().pipe(
      catchError(async (error: unknown) => {
        if (await this.clients.isGone(client)) throw notSignedIn();
        throw error;
      }),
    );
  }
}

export const CurrentClient = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  const request = ctx.switchToHttp().getRequest<ClientRequest>();
  if (!request.client) throw new Error('CurrentClient used without ClientGuard');
  return request.client;
});
