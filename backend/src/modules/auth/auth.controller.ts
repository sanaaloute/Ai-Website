import {
  Controller,
  Get,
  Post,
  Body,
  Headers,
  UseGuards,
  Res,
  Req,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { AuthGuard } from '@/common/guards/auth.guard';
import { CurrentUser } from '@/common/decorators/user.decorator';
import { User } from '@/types';
import { SupabaseService } from '@/lib/supabase.service';
import { CookieService } from '@/lib/cookie.service';
import { env, isLocalPostgresEnabled } from '@/config/env';
import { LocalAuthService } from './local-auth.service';
import { PrismaService } from '@/lib/prisma.service';

interface AuthResponse {
  success: boolean;
  user: User;
}

interface SignInDto {
  email: string;
  password: string;
}

interface SignUpDto {
  email: string;
  password: string;
  fullName?: string;
  full_name?: string;
  phone?: string;
}

interface ResetPasswordDto {
  email: string;
  redirectTo?: string;
}

interface UpdatePasswordDto {
  password: string;
  accessToken?: string;
  refreshToken?: string;
  code?: string;
}

const REFRESH_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

@Controller('api')
export class AuthController {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly cookies: CookieService,
    private readonly localAuth: LocalAuthService,
    private readonly prisma: PrismaService,
  ) {}

  private async ensureUserProfile(user: User, fullName?: string, phone?: string, isNewUser = false): Promise<void> {
    // Keep a public.users row so AuthGuard accepts the session. On sign-in never
    // overwrite profile fields that the user may have edited via PATCH /profile.
    try {
      const profile: Record<string, unknown> = {
        id: user.id,
        email: user.email,
        updated_at: new Date().toISOString(),
      };
      const fullNameValue = fullName ?? (isNewUser ? (user.user_metadata?.full_name as string | undefined) : undefined);
      const phoneValue = phone ?? (isNewUser ? (user.user_metadata?.phone as string | undefined) : undefined);
      if (fullNameValue) profile.full_name = fullNameValue;
      if (phoneValue) profile.phone = phoneValue;

      if (isLocalPostgresEnabled()) {
        await this.prisma.users.upsert({
          where: { id: user.id },
          create: {
            id: user.id,
            email: user.email || '',
            ...(profile.full_name ? { full_name: String(profile.full_name) } : {}),
            ...(profile.phone ? { phone: String(profile.phone) } : {}),
          },
          update: {},
        });
        return;
      }

      await this.supabase.admin.from('users').upsert(profile, { onConflict: 'id' });
    } catch {
      // Best-effort: database trigger also creates public.users on auth.users insert.
    }
  }

  private extractTokenFromRequest(req: Request): string | undefined {
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
      return authHeader.slice(7);
    }
    const cookies = req.headers['cookie'];
    if (!cookies) return undefined;
    const e = env();
    const names = [e.accessTokenCookieName, 'sb-access-token', 'supabase-auth-token'];
    for (const name of names) {
      const match = cookies.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
      if (match) return decodeURIComponent(match[1]);
    }
    return undefined;
  }

  @Get('auth/session')
  @UseGuards(AuthGuard)
  session(@CurrentUser() user: User) {
    return { user };
  }

  @Post('auth/signin')
  async signIn(
    @Body() body: SignInDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    if (!body.email || !body.password) {
      throw new HttpException({ success: false, error: 'email and password required' }, HttpStatus.BAD_REQUEST);
    }

    if (this.localAuth.isEnabled()) {
      const session = await this.localAuth.signIn(body.email, body.password);
      await this.ensureUserProfile(session.user, undefined, undefined, false);
      this.setSessionCookies(res, req, session.accessToken, session.refreshToken);
      return { success: true, user: session.user };
    }

    const { data, error } = await this.supabase.anon.auth.signInWithPassword({
      email: body.email,
      password: body.password,
    });

    if (error || !data.session || !data.user) {
      throw new HttpException(
        { success: false, error: error?.message || 'sign in failed' },
        HttpStatus.UNAUTHORIZED,
      );
    }

    await this.ensureUserProfile(data.user);

    this.cookies.setAccessToken(res, data.session.access_token, data.session.expires_in, req);
    this.cookies.setRefreshToken(res, data.session.refresh_token, REFRESH_COOKIE_MAX_AGE_SECONDS, req);

    return { success: true, user: data.user };
  }

  @Post('auth/signup')
  async signUp(
    @Body() body: SignUpDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    if (!body.email || !body.password) {
      throw new HttpException({ success: false, error: 'email and password required' }, HttpStatus.BAD_REQUEST);
    }

    if (this.localAuth.isEnabled()) {
      const fullName = body.fullName ?? body.full_name;
      const session = await this.localAuth.signUp(body.email, body.password, fullName, body.phone);
      await this.ensureUserProfile(session.user, fullName, body.phone, true);
      this.setSessionCookies(res, req, session.accessToken, session.refreshToken);
      return { success: true, user: session.user };
    }

    const { data, error } = await this.supabase.anon.auth.signUp({
      email: body.email,
      password: body.password,
      options: {
        data: {
          full_name: body.fullName,
          phone: body.phone,
        },
      },
    });

    if (error || !data.session || !data.user) {
      throw new HttpException(
        { success: false, error: error?.message || 'sign up failed' },
        HttpStatus.BAD_REQUEST,
      );
    }

    await this.ensureUserProfile(data.user, body.fullName, body.phone);

    this.cookies.setAccessToken(res, data.session.access_token, data.session.expires_in, req);
    this.cookies.setRefreshToken(res, data.session.refresh_token, REFRESH_COOKIE_MAX_AGE_SECONDS, req);

    return { success: true, user: data.user };
  }

  @Post('auth/signout')
  async signOut(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (this.localAuth.isEnabled()) {
      const refreshToken = this.extractRefreshToken(req);
      if (refreshToken) await this.localAuth.revoke(refreshToken);
      this.cookies.clearAuthCookies(res, req);
      return { success: true };
    }

    // Revoke the session server-side if a valid access token is present.
    const token = this.extractTokenFromRequest(req);
    if (token) {
      const { data } = await this.supabase.admin.auth.getUser(token);
      if (data.user) {
        await this.supabase.admin.auth.admin.signOut(token).catch(() => {
          // Best-effort revocation.
        });
      }
    }

    this.cookies.clearAuthCookies(res, req);
    return { success: true };
  }

  @Post('auth/refresh')
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (this.localAuth.isEnabled()) {
      const refreshToken = this.extractRefreshToken(req);
      if (!refreshToken) {
        throw new HttpException({ success: false, error: 'No active session' }, HttpStatus.UNAUTHORIZED);
      }
      const session = await this.localAuth.refresh(refreshToken);
      if (!session) {
        this.cookies.clearAuthCookies(res, req);
        throw new HttpException({ success: false, error: 'Invalid refresh token' }, HttpStatus.UNAUTHORIZED);
      }
      this.setSessionCookies(res, req, session.accessToken, session.refreshToken);
      return { success: true };
    }

    const cookies = req.headers['cookie'];
    const e = env();
    let refreshToken: string | undefined;
    if (cookies) {
      const match = cookies.match(new RegExp(`(?:^|;\\s*)${e.refreshTokenCookieName}=([^;]+)`));
      if (match) refreshToken = decodeURIComponent(match[1]);
    }

    // Legacy fallback for clients still sending the token in the body.
    if (!refreshToken && typeof req.body === 'object' && req.body !== null && 'refresh_token' in req.body) {
      refreshToken = (req.body as { refresh_token?: string }).refresh_token;
    }

    if (!refreshToken) {
      throw new HttpException({ success: false, error: 'refresh_token required' }, HttpStatus.BAD_REQUEST);
    }

    const { data, error } = await this.supabase.anon.auth.refreshSession({ refresh_token: refreshToken });

    if (error || !data.session) {
      const msg = (error?.message ?? '').toLowerCase();
      const isDeadSession =
        msg.includes('invalid refresh token') ||
        msg.includes('refresh token not found') ||
        msg.includes('token has been revoked') ||
        msg.includes('jwt expired');

      if (isDeadSession) {
        // Clear stale cookies so the client stops sending a dead refresh token.
        this.cookies.clearAuthCookies(res, req);
      }

      throw new HttpException(
        { success: false, error: error?.message || 'session refresh failed' },
        HttpStatus.UNAUTHORIZED,
      );
    }

    this.cookies.setAccessToken(res, data.session.access_token, data.session.expires_in, req);
    this.cookies.setRefreshToken(res, data.session.refresh_token, REFRESH_COOKIE_MAX_AGE_SECONDS, req);

    return { success: true };
  }

  @Post('auth/reset-password')
  async resetPassword(@Body() body: ResetPasswordDto) {
    if (this.localAuth.isEnabled()) {
      throw new HttpException(
        { success: false, error: 'Password recovery is unavailable in local PostgreSQL mode' },
        HttpStatus.NOT_IMPLEMENTED,
      );
    }
    if (!body.email) {
      throw new HttpException({ success: false, error: 'email required' }, HttpStatus.BAD_REQUEST);
    }
    const { error } = await this.supabase.anon.auth.resetPasswordForEmail(body.email, {
      redirectTo: body.redirectTo,
    });
    if (error) {
      throw new HttpException({ success: false, error: error.message }, HttpStatus.BAD_REQUEST);
    }
    return { success: true, message: 'Password reset email sent' };
  }

  @Post('auth/update-password')
  async updatePassword(@Body() body: UpdatePasswordDto, @Req() req?: Request, @Res({ passthrough: true }) res?: Response) {
    if (this.localAuth.isEnabled()) {
      const token = body.accessToken || (req ? this.extractTokenFromRequest(req) : undefined);
      const user = token ? this.localAuth.verifyAccessToken(token) : null;
      if (!user) {
        throw new HttpException({ success: false, error: 'Authentication required' }, HttpStatus.UNAUTHORIZED);
      }
      await this.localAuth.updatePassword(user.id, body.password || '');
      if (req && res) this.cookies.clearAuthCookies(res, req);
      return { success: true };
    }
    if (!body.password || body.password.length < 6) {
      throw new HttpException(
        { success: false, error: 'password required (min 6 characters)' },
        HttpStatus.BAD_REQUEST,
      );
    }

    // Exactly one grant shape: the implicit-flow token pair from the recovery
    // email's URL hash, or the PKCE code from its query param.
    const hasTokenPair = !!(body.accessToken && body.refreshToken);
    const hasCode = !!body.code;
    if (hasTokenPair === hasCode) {
      throw new HttpException(
        { success: false, error: 'provide either accessToken and refreshToken, or code' },
        HttpStatus.BAD_REQUEST,
      );
    }

    // Per-request client: setSession/exchangeCodeForSession mutate in-memory
    // auth state, which must not leak into the shared anon singleton.
    const client = this.supabase.createAnonClient();
    const { error: sessionError } = hasTokenPair
      ? await client.auth.setSession({
          access_token: body.accessToken!,
          refresh_token: body.refreshToken!,
        })
      : await client.auth.exchangeCodeForSession(body.code!);
    if (sessionError) throw this.recoveryGrantError(sessionError);

    const { error } = await client.auth.updateUser({ password: body.password });
    if (error) throw this.recoveryGrantError(error);

    return { success: true, message: 'Password updated' };
  }

  /** Expired/invalid recovery grants are credential failures (401), not bad input (400). */
  private recoveryGrantError(error: { message: string }): HttpException {
    const msg = error.message.toLowerCase();
    const isInvalidGrant =
      msg.includes('invalid') || msg.includes('expired') || msg.includes('grant') || msg.includes('token');
    return new HttpException(
      { success: false, error: error.message },
      isInvalidGrant ? HttpStatus.UNAUTHORIZED : HttpStatus.BAD_REQUEST,
    );
  }

  @Post('reset')
  async legacyReset(@Body() body: { email?: string; redirectTo?: string }) {
    if (this.localAuth.isEnabled()) {
      throw new HttpException(
        { success: false, error: 'Password recovery is unavailable in local PostgreSQL mode' },
        HttpStatus.NOT_IMPLEMENTED,
      );
    }
    if (!body.email) {
      throw new HttpException({ success: false, error: 'email required' }, HttpStatus.BAD_REQUEST);
    }
    const { error } = await this.supabase.anon.auth.resetPasswordForEmail(body.email, {
      redirectTo: body.redirectTo,
    });
    if (error) {
      throw new HttpException({ success: false, error: error.message }, HttpStatus.BAD_REQUEST);
    }
    return { success: true, message: 'Password reset email sent' };
  }

  private setSessionCookies(
    res: Response,
    req: Request,
    accessToken: string,
    refreshToken: string,
  ): void {
    this.cookies.setAccessToken(res, accessToken, 60 * 60, req);
    this.cookies.setRefreshToken(res, refreshToken, REFRESH_COOKIE_MAX_AGE_SECONDS, req);
  }

  private extractRefreshToken(req: Request): string | undefined {
    const cookieHeader = req.headers.cookie;
    if (!cookieHeader) return undefined;
    const name = env().refreshTokenCookieName;
    const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return match ? decodeURIComponent(match[1]) : undefined;
  }
}
