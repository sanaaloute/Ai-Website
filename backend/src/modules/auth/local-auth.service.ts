import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import * as jwt from 'jsonwebtoken';
import { User } from '@/types';
import { PrismaService } from '@/lib/prisma.service';
import { getLocalAuthJwtSecret, isLocalPostgresEnabled } from '@/config/env';

const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface LocalUserRow {
  id: string;
  email: string;
  password_hash: string | null;
  user_metadata: Record<string, unknown> | null;
}

interface LocalSessionRow {
  session_id: string;
  id: string;
  email: string;
  user_metadata: Record<string, unknown> | null;
}

export interface LocalAuthSession {
  user: User;
  accessToken: string;
  refreshToken: string;
}

@Injectable()
export class LocalAuthService {
  constructor(private readonly prisma: PrismaService) {}

  isEnabled(): boolean {
    return isLocalPostgresEnabled();
  }

  async signUp(
    email: string,
    password: string,
    fullName?: string,
    phone?: string,
  ): Promise<LocalAuthSession> {
    const normalizedEmail = email.trim().toLowerCase();
    if (password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) {
      throw new BadRequestException('Password must be at least 8 characters and no more than 72 UTF-8 bytes');
    }
    const existing = await this.findUserByEmail(normalizedEmail);
    if (existing) {
      throw new ConflictException('An account with this email already exists');
    }

    const metadata: Record<string, string> = {};
    if (fullName) metadata.full_name = fullName;
    if (phone) metadata.phone = phone;

    const id = randomUUID();
    const passwordHash = await bcrypt.hash(password, 12);
    let rows: LocalUserRow[];
    try {
      rows = await this.prisma.$queryRaw<LocalUserRow[]>`
        INSERT INTO auth.users (id, email, password_hash, raw_user_meta_data)
        VALUES (
          ${id}::uuid,
          ${normalizedEmail},
          ${passwordHash},
          ${JSON.stringify(metadata)}::jsonb
        )
        RETURNING
          id::text AS id,
          email,
          password_hash,
          raw_user_meta_data AS user_metadata
      `;
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException('An account with this email already exists');
      }
      throw error;
    }

    return this.createSession(rows[0]);
  }

  async signIn(email: string, password: string): Promise<LocalAuthSession> {
    const user = await this.findUserByEmail(email.trim().toLowerCase());
    if (!user?.password_hash || !(await bcrypt.compare(password, user.password_hash))) {
      throw new UnauthorizedException({ success: false, error: 'Invalid email or password' });
    }
    return this.createSession(user);
  }

  async refresh(refreshToken: string): Promise<LocalAuthSession | null> {
    const oldHash = this.hashToken(refreshToken);
    const rows = await this.prisma.$queryRaw<LocalSessionRow[]>`
      SELECT
        sessions.id::text AS session_id,
        users.id::text AS id,
        users.email,
        users.raw_user_meta_data AS user_metadata
      FROM auth.local_sessions AS sessions
      JOIN auth.users AS users ON users.id = sessions.user_id
      WHERE sessions.refresh_token_hash = ${oldHash}
        AND sessions.expires_at > now()
      LIMIT 1
    `;
    const session = rows[0];
    if (!session) return null;

    const nextRefreshToken = this.newRefreshToken();
    const updated = await this.prisma.$executeRaw`
      UPDATE auth.local_sessions
      SET refresh_token_hash = ${this.hashToken(nextRefreshToken)}
      WHERE id = ${session.session_id}::uuid
        AND refresh_token_hash = ${oldHash}
        AND expires_at > now()
    `;
    if (updated !== 1) return null;

    return this.issueTokens(this.toUser(session), nextRefreshToken);
  }

  async revoke(refreshToken: string): Promise<void> {
    await this.prisma.$executeRaw`
      DELETE FROM auth.local_sessions
      WHERE refresh_token_hash = ${this.hashToken(refreshToken)}
    `;
  }

  verifyAccessToken(token: string): User | null {
    try {
      const payload = jwt.verify(token, this.jwtSecret(), {
        algorithms: ['HS256'],
        issuer: 'ai-website-local',
        audience: 'authenticated',
      });
      if (typeof payload === 'string' || typeof payload.sub !== 'string' || typeof payload.email !== 'string') {
        return null;
      }
      return this.toUser({
        id: payload.sub,
        email: payload.email,
        user_metadata:
          typeof payload.user_metadata === 'object' && payload.user_metadata !== null
            ? (payload.user_metadata as Record<string, unknown>)
            : {},
      });
    } catch {
      return null;
    }
  }

  private async findUserByEmail(email: string): Promise<LocalUserRow | null> {
    const rows = await this.prisma.$queryRaw<LocalUserRow[]>`
      SELECT
        id::text AS id,
        email,
        password_hash,
        raw_user_meta_data AS user_metadata
      FROM auth.users
      WHERE lower(email) = ${email}
      LIMIT 1
    `;
    return rows[0] ?? null;
  }

  private async createSession(user: LocalUserRow): Promise<LocalAuthSession> {
    const refreshToken = this.newRefreshToken();
    await this.prisma.$executeRaw`
      INSERT INTO auth.local_sessions (user_id, refresh_token_hash, expires_at)
      VALUES (
        ${user.id}::uuid,
        ${this.hashToken(refreshToken)},
        ${new Date(Date.now() + REFRESH_TOKEN_TTL_MS)}
      )
    `;
    return this.issueTokens(this.toUser(user), refreshToken);
  }

  private issueTokens(user: User, refreshToken: string): LocalAuthSession {
    const accessToken = jwt.sign(
      {
        aud: 'authenticated',
        email: user.email,
        role: 'authenticated',
        user_metadata: user.user_metadata,
      },
      this.jwtSecret(),
      {
        algorithm: 'HS256',
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
        issuer: 'ai-website-local',
        subject: user.id,
      },
    );
    return { user, accessToken, refreshToken };
  }

  private toUser(user: {
    id: string;
    email: string;
    user_metadata: Record<string, unknown> | null;
  }): User {
    return {
      id: user.id,
      aud: 'authenticated',
      role: 'authenticated',
      email: user.email,
      phone: '',
      app_metadata: { provider: 'email', providers: ['email'] },
      user_metadata: user.user_metadata ?? {},
      identities: [],
      is_anonymous: false,
    } as unknown as User;
  }

  private newRefreshToken(): string {
    return randomBytes(48).toString('base64url');
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  async updatePassword(userId: string, newPassword: string): Promise<void> {
    if (newPassword.length < 8 || Buffer.byteLength(newPassword, 'utf8') > 72) {
      throw new BadRequestException('Password must be at least 8 characters and no more than 72 UTF-8 bytes');
    }
    const passwordHash = await bcrypt.hash(newPassword, 12);
    await this.prisma.$executeRaw`
      UPDATE auth.users SET password_hash = ${passwordHash} WHERE id = ${userId}::uuid
    `;
    await this.prisma.$executeRaw`
      DELETE FROM auth.local_sessions WHERE user_id = ${userId}::uuid
    `;
  }

  private jwtSecret(): string {
    const secret = getLocalAuthJwtSecret();
    if (!secret || secret.length < 32) {
      throw new Error('LOCAL_AUTH_JWT_SECRET must be set to at least 32 characters in local PostgreSQL mode');
    }
    return secret;
  }

  private isUniqueViolation(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false;
    const candidate = error as {
      code?: unknown;
      message?: unknown;
      meta?: { code?: unknown };
    };
    return (
      candidate.code === 'P2002' ||
      candidate.code === '23505' ||
      candidate.meta?.code === '23505' ||
      (typeof candidate.message === 'string' && candidate.message.includes('23505'))
    );
  }
}
