import 'reflect-metadata';
import {
  MembershipGuard,
  RequireFrontDesk,
  RequireRoles,
} from '../src/organizations/membership.guard';
import { Test, type TestingModule } from '@nestjs/testing';
import { DiscoveryModule } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { AccessTokenService } from '../src/auth/access-token.service';
import { ClientService } from '../src/client/client.service';
import { RequestMethod, type CanActivate, type Type } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ApplicationConfig, DiscoveryService } from '@nestjs/core';
import { GuardsConsumer } from '@nestjs/core/guards/guards-consumer';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { AppException } from '../src/common/app-exception';

const orgId = '00000000-0000-4000-8000-000000000001';
const locationId = '00000000-0000-4000-8000-000000000002';
const actors = ['owner', 'manager', 'reception', 'specialist', 'otherSalon', 'client'] as const;
let app: TestingModule;

beforeAll(async () => {
  app = await Test.createTestingModule({ imports: [AppModule, DiscoveryModule] })
    .overrideProvider(PrismaService)
    .useValue({
      user: { findUnique: async () => null },
      membership: {
        findUnique: async ({
          where: {
            userId_organizationId: { userId, organizationId },
          },
        }: {
          where: { userId_organizationId: { userId: string; organizationId: string } };
        }) => {
          if (organizationId !== orgId || userId === 'otherSalon') return null;
          return {
            id: userId,
            status: 'active',
            role: ['owner', 'manager'].includes(userId) ? userId : 'staff',
            staffAccess: userId === 'reception' ? 'reception' : 'specialist',
            locations: [{ locationId }],
          };
        },
      },
    })
    .overrideProvider(AccessTokenService)
    .useValue({ verify: (actor: string) => (actor === 'client' ? null : { userId: actor }) })
    .overrideProvider(ClientService)
    .useValue({
      authenticate: async (actor: string) => (actor === 'client' ? { personId: actor } : null),
    })
    .compile();
});
afterAll(async () => {
  await app?.close();
});
function guards(target: object) {
  const entries: (Type<CanActivate> | CanActivate)[] =
    Reflect.getMetadata(GUARDS_METADATA, target) ?? [];
  return entries.map((entry) => (typeof entry === 'function' ? app.get(entry) : entry));
}

// Exercise Nest's access decisions without running handlers or their side effects.
// "pass" means the service still has to enforce its record and field rules.
it('keeps the guard decision for every registered method and path', async () => {
  const globalGuards = app.get(ApplicationConfig).getGlobalGuards();
  const consumer = new GuardsConsumer();
  const groups = new Map<string, string[]>();
  for (const { metatype, instance } of app.get(DiscoveryService).getControllers()) {
    if (!metatype) continue;
    const base = Reflect.getMetadata(PATH_METADATA, metatype);
    for (const key of Object.getOwnPropertyNames(metatype.prototype)) {
      const handler = metatype.prototype[key];
      if (key === 'constructor' || typeof handler !== 'function') continue;
      const method: RequestMethod | undefined = Reflect.getMetadata(METHOD_METADATA, handler);
      if (method === undefined) continue;
      const path = ['/v1', base, Reflect.getMetadata(PATH_METADATA, handler)]
        .join('/')
        .replace(/\/+/g, '/')
        .replace(/\/$/, '');
      const chain = [...globalGuards, ...guards(metatype), ...guards(handler)];
      const results = [];
      for (const actor of actors) {
        const req = {
          params: { orgId, locationId },
          header: (name: string) => (name === 'authorization' ? 'Bearer ' + actor : undefined),
        };
        try {
          const pass = await consumer.tryActivate(chain, [req], instance, handler, 'http');
          results.push(pass ? 'pass' : '403');
        } catch (error) {
          if (!(error instanceof AppException)) throw error;
          results.push(String(error.getStatus()));
        }
      }
      const policy = results.join(' ');
      const routes = groups.get(policy) ?? [];
      routes.push(RequestMethod[method] + ' ' + path);
      groups.set(policy, routes);
    }
  }
  const table = [
    actors.join(' '),
    ...Array.from(groups.keys())
      .sort()
      .map((policy) => [policy, ...groups.get(policy)!.sort()].join('\n')),
  ].join('\n\n');
  await expect(table + '\n').toMatchFileSnapshot('./k02-rights.txt');
}, 30000);

// An explicit method policy replaces the controller policy as a whole.
@RequireFrontDesk()
class TeamController {
  list() {}

  @RequireRoles('owner')
  update() {}
}

it('uses the method role list instead of the controller front desk grant', async () => {
  const controller = new TeamController();
  const consumer = new GuardsConsumer();
  const check = (method: 'list' | 'update', userId: string) =>
    consumer.tryActivate(
      [app.get(MembershipGuard)],
      [{ params: { orgId }, auth: { userId } }],
      controller,
      controller[method],
      'http',
    );
  await expect(check('list', 'reception')).resolves.toBe(true);
  await expect(check('update', 'owner')).resolves.toBe(true);
  await expect(check('update', 'manager')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(check('update', 'reception')).rejects.toMatchObject({ code: 'FORBIDDEN' });
});
