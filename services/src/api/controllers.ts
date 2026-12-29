import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Headers, HttpCode, Inject, NotFoundException, Param, ParseIntPipe, Post, Query, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { AuthService, type Tokens, type User } from './auth.js';
import { CurrentUser, Public, Roles } from './guard.js';
import { IncidentsService } from './incidents.js';
import { POOL } from './tokens.js';

export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  return result.data;
}

const Credentials = z.object({ username: z.string().min(1).max(64), password: z.string().min(1).max(200) });
const RefreshBody = z.object({ refreshToken: z.string().min(1).max(200).optional() }).optional();
const COOKIE = 'refresh';
const cookieOptions = () => ({
  httpOnly: true, sameSite: 'strict' as const, secure: process.env.COOKIE_SECURE === 'true', path: '/auth',
});

@Public()
@UseGuards(ThrottlerGuard)
@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post('login') @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { username, password } = parse(Credentials, body);
    return this.reply(await this.auth.login(username, password), req, res);
  }

  @Post('refresh') @HttpCode(200)
  async refresh(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.reply(await this.auth.refresh(this.token(body, req)), req, res);
  }

  @Post('logout') @HttpCode(204)
  async logout(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(this.token(body, req));
    res.clearCookie(COOKIE, cookieOptions());
  }

  private token(body: unknown, req: Request): string {
    const token = parse(RefreshBody, body)?.refreshToken ?? (req.cookies as Record<string, string>)[COOKIE];
    if (!token) throw new UnauthorizedException('Please log in');
    return token;
  }

  /** Browsers get the refresh token in a cookie scripts cannot read. The mobile app stores it itself. */
  private reply({ refreshToken, ...rest }: Tokens, req: Request, res: Response) {
    if (req.headers['x-client'] === 'mobile') return { ...rest, refreshToken };
    res.cookie(COOKIE, refreshToken, { ...cookieOptions(), maxAge: 7 * 86_400_000 });
    return rest;
  }
}

@Controller('incidents')
export class IncidentsController {
  constructor(@Inject(IncidentsService) private readonly incidents: IncidentsService) {}

  @Get('hourly')
  hourly(@Query('hours') hours?: string) {
    return this.incidents.hourly(parse(z.coerce.number().int().min(1).max(168), hours ?? 24));
  }

  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.incidents.get(id);
  }

  @Post(':id/acknowledge') @HttpCode(200)
  acknowledge(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: User, @Headers('idempotency-key') key?: string) {
    return this.incidents.acknowledge(id, user.id, parse(z.string({ error: 'Idempotency-Key header is required' }).min(8).max(100), key));
  }
}

const unit = z.number().min(0).max(1);
const NewZone = z.object({
  stream: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(64),
  polygon: z.array(z.tuple([unit, unit])).min(3).max(50),
});

@Controller('zones')
export class ZonesController {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  @Get()
  async list() {
    return (await this.pool.query('SELECT id::int, stream, name, polygon FROM zones WHERE active ORDER BY stream, name')).rows;
  }

  /** Re-using the name of a removed zone brings it back with the new shape. */
  @Post() @Roles('admin')
  async create(@Body() body: unknown) {
    const zone = parse(NewZone, body);
    const { rows } = await this.pool.query(
      `INSERT INTO zones (stream, name, polygon) VALUES ($1, $2, $3)
       ON CONFLICT (stream, name) DO UPDATE SET polygon = EXCLUDED.polygon, active = true WHERE NOT zones.active
       RETURNING id::int, stream, name, polygon`,
      [zone.stream, zone.name, JSON.stringify(zone.polygon)],
    );
    if (!rows[0]) throw new ConflictException('This stream already has a zone with that name');
    return rows[0];
  }

  /** Hidden rather than deleted, because old incidents still refer to it. */
  @Delete(':id') @Roles('admin') @HttpCode(204)
  async remove(@Param('id', ParseIntPipe) id: number) {
    const { rowCount } = await this.pool.query('UPDATE zones SET active = false WHERE id = $1 AND active', [id]);
    if (!rowCount) throw new NotFoundException('No such zone');
  }
}

@Public()
@Controller('health')
export class HealthController {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  @Get()
  async health() {
    await this.pool.query('SELECT 1');
    return { status: 'ok' };
  }
}
