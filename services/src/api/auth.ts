import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { UnauthorizedException } from '@nestjs/common';
import { jwtVerify, SignJWT } from 'jose';
import type { Pool } from 'pg';
import { transaction } from '../common/db.js';

export type Role = 'admin' | 'operator';
export interface User { id: number; username: string; role: Role }
export interface Tokens { accessToken: string; refreshToken: string; user: User }

const ACCESS_MINUTES = 10;
const REFRESH_DAYS = 7;
const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
const sha256 = (text: string) => createHash('sha256').update(text).digest();

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt, 32)).toString('hex')}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(':').map((part) => Buffer.from(part, 'hex'));
  return timingSafeEqual(await derive(password, salt!, 32), hash!);
}

export class AuthService {
  private readonly secret: Uint8Array;
  private readonly decoy = hashPassword(randomUUID());

  constructor(private readonly pool: Pool, secret = process.env.JWT_SECRET) {
    if (!secret || secret.length < 32) throw new Error('JWT_SECRET must have at least 32 characters');
    this.secret = new TextEncoder().encode(secret);
  }

  async createUser(username: string, password: string, role: Role): Promise<void> {
    await this.pool.query(
      'INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3) ON CONFLICT (username) DO NOTHING',
      [username, await hashPassword(password), role],
    );
  }

  async login(username: string, password: string): Promise<Tokens> {
    const { rows } = await this.pool.query<User & { password_hash: string }>(
      'SELECT id::int, username, role, password_hash FROM users WHERE username = $1',
      [username],
    );
    const found = rows[0];
    // Unknown names take as long as wrong passwords, so timing does not reveal who exists.
    const valid = await checkPassword(password, found?.password_hash ?? (await this.decoy));
    if (!found || !valid) throw new UnauthorizedException('Wrong username or password');
    const user: User = { id: found.id, username: found.username, role: found.role };
    return this.issue(this.pool, user, randomUUID());
  }

  async refresh(token: string): Promise<Tokens> {
    // The theft case must commit its changes, so it returns null instead of throwing inside.
    const result = await transaction(this.pool, async (db) => {
      const { rows } = await db.query<User & { family: string; used: boolean; expired: boolean }>(
        `SELECT u.id::int, u.username, u.role, t.family, t.used_at IS NOT NULL AS used, t.expires_at < now() AS expired
         FROM refresh_tokens t JOIN users u ON u.id = t.user_id WHERE t.hash = $1 FOR UPDATE OF t`,
        [sha256(token)],
      );
      const row = rows[0];
      if (!row || row.expired) return null;
      if (row.used) {
        await db.query('DELETE FROM refresh_tokens WHERE family = $1', [row.family]);
        return null;
      }
      await db.query('UPDATE refresh_tokens SET used_at = now() WHERE hash = $1', [sha256(token)]);
      return this.issue(db, { id: row.id, username: row.username, role: row.role }, row.family);
    });
    if (!result) throw new UnauthorizedException('Please log in again');
    return result;
  }

  async logout(token: string): Promise<void> {
    await this.pool.query(
      'DELETE FROM refresh_tokens WHERE family = (SELECT family FROM refresh_tokens WHERE hash = $1)',
      [sha256(token)],
    );
  }

  async verify(accessToken: string): Promise<User> {
    try {
      const { payload } = await jwtVerify(accessToken, this.secret, {
        algorithms: ['HS256'], issuer: 'sentrystream', audience: 'sentrystream-api',
      });
      return { id: Number(payload.sub), username: payload.username as string, role: payload.role as Role };
    } catch {
      throw new UnauthorizedException('Access token is missing, wrong or expired');
    }
  }

  private async issue(db: Pick<Pool, 'query'>, user: User, family: string): Promise<Tokens> {
    const refreshToken = randomBytes(32).toString('base64url');
    await db.query(
      `INSERT INTO refresh_tokens (hash, family, user_id, expires_at) VALUES ($1, $2, $3, now() + make_interval(days => $4))`,
      [sha256(refreshToken), family, user.id, REFRESH_DAYS],
    );
    const accessToken = await new SignJWT({ username: user.username, role: user.role })
      .setProtectedHeader({ alg: 'HS256' }).setSubject(String(user.id)).setIssuer('sentrystream')
      .setAudience('sentrystream-api').setIssuedAt().setExpirationTime(`${ACCESS_MINUTES}m`).sign(this.secret);
    return { accessToken, refreshToken, user };
  }
}
