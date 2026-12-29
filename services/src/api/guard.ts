import { type CanActivate, type ExecutionContext, ForbiddenException, Inject, Injectable, SetMetadata, createParamDecorator } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GqlExecutionContext } from '@nestjs/graphql';
import type { Request } from 'express';
import { AuthService, type Role, type User } from './auth.js';

type AuthedRequest = Request & { user?: User };

export const Public = () => SetMetadata('public', true);
export const Roles = (...roles: Role[]) => SetMetadata('roles', roles);

const requestOf = (context: ExecutionContext): AuthedRequest =>
  context.getType<string>() === 'graphql'
    ? GqlExecutionContext.create(context).getContext<{ req: AuthedRequest }>().req
    : context.switchToHttp().getRequest<AuthedRequest>();

export const CurrentUser = createParamDecorator((_: unknown, context: ExecutionContext) => requestOf(context).user);

/** Applied to everything. A route is open only if it says so with @Public(). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(Reflector) private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType<string>() === 'ws') return true; // the gateway checks its own connections
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>('public', targets)) return true;
    const request = requestOf(context);
    const [scheme, token] = (request.headers.authorization ?? '').split(' ');
    request.user = await this.auth.verify(scheme === 'Bearer' ? (token ?? '') : '');
    const roles = this.reflector.getAllAndOverride<Role[]>('roles', targets);
    if (roles && !roles.includes(request.user.role)) throw new ForbiddenException('Your role cannot do this');
    return true;
  }
}
