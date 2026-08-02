import {
  Controller,
  Get,
  Post,
  Query,
  Body,
  UseGuards,
  Res,
  Req,
  HttpStatus,
  HttpException,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import * as dns from 'node:dns';
import { AuthGuard } from '@/common/guards/auth.guard';
import { CurrentUser } from '@/common/decorators/user.decorator';
import { User } from '@/types';
import { GithubService } from '@/lib/github.service';
import { DeployService } from '@/lib/deploy/deploy.service';
import { VercelService } from '@/lib/vercel.service';
import { IntegrationTokenService } from '@/lib/integration-token.service';

import { E2BService } from '@/lib/e2b.service';
import { IdempotencyService } from '@/lib/idempotency.service';
import { SupabaseService } from '@/lib/supabase.service';
import { ProjectService } from '@/modules/project/project.service';
import { EntitlementsService } from '@/modules/billing/entitlements.service';
import { env } from '@/config/env';

const OAUTH_STATE_COOKIE = 'github_oauth_state';
const OAUTH_NEXT_COOKIE = 'github_oauth_next';
const GITHUB_ACCESS_COOKIE = 'github_access';
const GITHUB_REFRESH_COOKIE = 'github_refresh';

const GITHUB_PROVIDER = 'github';

/** Strict FQDN check for custom domains (e.g. app.example.com). */
const CUSTOM_DOMAIN_REGEX = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;

@Controller('api')
export class IntegrationController {
  private readonly logger = new Logger(IntegrationController.name);

  constructor(
    private readonly github: GithubService,
    private readonly deploy: DeployService,
    private readonly vercel: VercelService,
    private readonly tokens: IntegrationTokenService,

    private readonly e2b: E2BService,
    private readonly supabase: SupabaseService,
    private readonly idempotency: IdempotencyService,
    private readonly projectService: ProjectService,
    private readonly entitlements: EntitlementsService,
  ) {}

  private cookieOptions(domain: string) {
    const opts: { httpOnly: boolean; path: string; domain?: string } = { httpOnly: true, path: '/' };
    if (domain && domain !== 'localhost') {
      opts.domain = domain;
    }
    return opts;
  }

  // ---------------------------------------------------------------------------
  // GitHub OAuth + push
  // ---------------------------------------------------------------------------

  @Get('github/authorize')
  authorize(@Query('next') next: string, @Res() res: Response) {
    const state = crypto.randomUUID();
    const e = env();
    const opts = this.cookieOptions(e.githubCookieDomain);
    res.cookie(OAUTH_STATE_COOKIE, state, opts);
    res.cookie(OAUTH_NEXT_COOKIE, next ?? '/', opts);
    res.redirect(this.github.authorizeUrl(state, next));
  }

  @Get('github/callback')
  async callback(@Query('code') code: string, @Query('state') state: string, @Req() req: Request, @Res() res: Response) {
    try {
      const cookies = req.headers.cookie ?? '';
      const expectedState = this.parseCookie(cookies, OAUTH_STATE_COOKIE);
      const next = this.parseCookie(cookies, OAUTH_NEXT_COOKIE) ?? '/';
      const e = env();

      if (!expectedState || expectedState !== state) {
        return res.status(HttpStatus.BAD_REQUEST).json({ success: false, error: 'Invalid OAuth state' });
      }

      const token = await this.github.exchangeCode(code);
      if (!token) {
        return res.status(HttpStatus.BAD_REQUEST).json({ success: false, error: 'OAuth exchange failed' });
      }

      const opts = this.cookieOptions(e.githubCookieDomain);
      res.clearCookie(OAUTH_STATE_COOKIE, opts);
      res.clearCookie(OAUTH_NEXT_COOKIE, opts);
      // Tokens are stored encrypted server-side only; no access/refresh cookies.

      // Persist tokens server-side so they survive cross-device sessions.
      const accessCookie = this.parseCookie(req.headers.cookie ?? '', env().accessTokenCookieName);
      if (accessCookie) {
        try {
          const { data: userData } = await this.supabase.admin.auth.getUser(accessCookie);
          if (userData.user) {
            await this.tokens.upsert(userData.user.id, GITHUB_PROVIDER, token.access_token, token.refresh_token);
          }
        } catch (storeErr) {
          this.logger.warn(
            `Could not store GitHub tokens in DB: ${storeErr instanceof Error ? storeErr.message : String(storeErr)}`,
          );
        }
      }

      return res.redirect(next);
    } catch (err) {
      if (err instanceof HttpException) throw err;
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`GitHub OAuth callback error: ${message}`);
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ success: false, error: `GitHub callback failed: ${message}` });
    }
  }

  @Get('github/status')
  @UseGuards(AuthGuard)
  async githubStatus(@CurrentUser() user: User, @Res() res: Response) {
    const { accessToken, refreshToken, loadedFromDb } = await this.resolveGithubTokens(user.id);

    if (!accessToken) {
      return res.json({ connected: false });
    }

    const auth = await this.github.ensureValidToken(accessToken, refreshToken);

    if (auth) {
      if (loadedFromDb || auth.accessToken !== accessToken || auth.refreshToken !== refreshToken) {
        await this.tokens.upsert(user.id, GITHUB_PROVIDER, auth.accessToken, auth.refreshToken);
      }
      return res.json({ connected: true });
    }

    return res.json({ connected: false });
  }

  @Post('github/push')
  @UseGuards(AuthGuard)
  async githubPush(
    @CurrentUser() user: User,
    @Body() body: { repoName?: string; files?: Array<{ path: string; content: string }>; aiWebsiteProjectId?: string },
  ) {
    if (!body.repoName || !body.files) throw new HttpException({ success: false, error: 'repoName and files required' }, HttpStatus.BAD_REQUEST);

    await this.entitlements.assertFeature(user.id, 'github_push');

    const projectId = body.aiWebsiteProjectId;

    const { accessToken, refreshToken, loadedFromDb } = await this.resolveGithubTokens(user.id);

    if (!accessToken) {
      throw new HttpException({ success: false, error: 'GitHub not connected' }, HttpStatus.UNAUTHORIZED);
    }

    const result = await this.github.push(accessToken, body.repoName, body.files, refreshToken);

    if (!result.ok) {
      const isSessionExpired = /session expired|reconnect/i.test(result.error || '');
      throw new HttpException(
        { success: false, error: result.error || 'GitHub push failed', reconnect: isSessionExpired },
        isSessionExpired ? HttpStatus.UNAUTHORIZED : HttpStatus.BAD_GATEWAY,
      );
    }

    const finalAccess = result.accessToken || accessToken;
    const finalRefresh = result.refreshToken || refreshToken;

    if (loadedFromDb || result.accessToken || result.refreshToken) {
      await this.tokens.upsert(user.id, GITHUB_PROVIDER, finalAccess, finalRefresh);
    }

    if (projectId && result.repoUrl) {
      await this.supabase.admin
        .from('projects')
        .update({ github_repo_url: result.repoUrl })
        .eq('id', projectId)
        .eq('user_id', user.id);

      await this.projectService.upsertAiWebsiteJson(user.id, projectId, {
        deployment: { githubRepoUrl: result.repoUrl },
      });
    }

    return result;
  }

  @Post('github/disconnect')
  @UseGuards(AuthGuard)
  async githubDisconnect(@CurrentUser() user: User, @Res({ passthrough: true }) res: Response) {
    await this.tokens.delete(user.id, GITHUB_PROVIDER);
    const opts = this.cookieOptions(env().githubCookieDomain);
    res.clearCookie(GITHUB_ACCESS_COOKIE, opts);
    res.clearCookie(GITHUB_REFRESH_COOKIE, opts);
    return { success: true, disconnected: true };
  }

  // ---------------------------------------------------------------------------
  // Deploy provider discovery (lets the UI adapt before the first deploy)
  // ---------------------------------------------------------------------------

  @Get('deploy/provider')
  @UseGuards(AuthGuard)
  async deployProvider() {
    return { success: true, provider: env().deployProvider };
  }

  // ---------------------------------------------------------------------------
  // Vercel deploy
  // ---------------------------------------------------------------------------

  @Get('vercel/check-domain')
  @UseGuards(AuthGuard)
  async checkDomain(@Query('domain') domain: string) {
    if (!domain) throw new HttpException({ success: false, error: 'domain required' }, HttpStatus.BAD_REQUEST);
    const result = await this.deploy.checkDomain(domain);
    return { success: true, ...result };
  }

  @Post('vercel/deploy')
  @UseGuards(AuthGuard)
  async deploySite(
    @CurrentUser() user: User,
    @Body() body: { repoUrl?: string; projectName?: string; customDomain?: string; projectId?: string; idempotencyKey?: string },
  ) {
    if (!body.repoUrl || !body.projectName) {
      throw new HttpException({ success: false, error: 'repoUrl and projectName required' }, HttpStatus.BAD_REQUEST);
    }

    await this.entitlements.assertFeature(user.id, 'deploy');
    if (body.customDomain) {
      await this.entitlements.assertFeature(user.id, 'custom_domain');
    }

    const repoUrl = body.repoUrl;
    const projectName = body.projectName;

    const { accessToken: githubToken, refreshToken: githubRefreshToken, loadedFromDb } = await this.resolveGithubTokens(
      user.id,
    );

    if (!githubToken) {
      throw new HttpException({ success: false, error: 'GitHub access token required' }, HttpStatus.UNAUTHORIZED);
    }

    // Verify the repo exists and is reachable before asking Vercel to import it.
    const projectInfo = await this.github.getProject(githubToken, repoUrl, githubRefreshToken);
    if (!projectInfo.ok) {
      throw new HttpException(
        { success: false, error: projectInfo.error || 'Could not resolve GitHub repository' },
        HttpStatus.BAD_GATEWAY,
      );
    }

    // Refresh the stored GitHub token if ensureValidToken rotated it.
    if (projectInfo.accessToken) {
      const finalAccess = projectInfo.accessToken || githubToken;
      const finalRefresh = projectInfo.refreshToken || githubRefreshToken;
      if (loadedFromDb || projectInfo.accessToken || projectInfo.refreshToken) {
        await this.tokens.upsert(user.id, GITHUB_PROVIDER, finalAccess, finalRefresh);
      }
    }

    const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey : '';
    return this.idempotency.process(
      idempotencyKey,
      async () => {
        const baseDomain =
          this.deploy.activeProvider === 'vercel'
            ? env().vercelDefaultDomain || 'vercel.app'
            : env().deployBaseDomain;
        const domainUrl = body.customDomain ? `https://${body.customDomain}` : `https://${projectName}.${baseDomain}`;

        const result = await this.deploy.deploy({
          repoUrl,
          projectName,
          customDomain: body.customDomain,
          projectId: body.projectId,
          // Self-hosted repo-based providers (openhost) use this to add a
          // deploy key when the repository is private.
          githubToken,
        });

        if (!result.ok) {
          throw new HttpException(
            { success: false, error: result.error || 'Vercel deploy failed' },
            HttpStatus.BAD_GATEWAY,
          );
        }

        if (body.projectId && result.appUuid) {
          const appUuid = String(result.appUuid);
          const finalDomainUrl = String(result.domainUrl || domainUrl);
          const deployedAt = new Date().toISOString();
          const isOpenhost = this.deploy.activeProvider === 'openhost';
          await this.supabase.admin
            .from('projects')
            .update(
              isOpenhost
                ? {
                    openhost_app_uuid: appUuid,
                    openhost_domain_url: finalDomainUrl,
                  }
                : {
                    vercel_project_id: appUuid,
                    vercel_domain_url: finalDomainUrl,
                    vercel_deployed_at: deployedAt,
                  },
            )
            .eq('id', body.projectId)
            .eq('user_id', user.id);

          await this.projectService.upsertAiWebsiteJson(user.id, body.projectId, {
            project: { name: projectName },
            deployment: isOpenhost
              ? {
                  platform: this.deploy.activeProvider,
                  githubRepoUrl: repoUrl,
                  openhostAppUuid: appUuid,
                  openhostDomainUrl: finalDomainUrl,
                  openhostDeployedAt: deployedAt,
                }
              : {
                  platform: this.deploy.activeProvider,
                  githubRepoUrl: repoUrl,
                  vercelProjectId: appUuid,
                  vercelDomainUrl: finalDomainUrl,
                  vercelDeployedAt: deployedAt,
                },
          });
        }
        return { ...result, provider: this.deploy.activeProvider };
      },
      86400,
    );
  }

  @Get('vercel/status')
  @UseGuards(AuthGuard)
  async vercelStatus(@Query('deploymentUuid') deploymentUuid: string, @Query('appUuid') appUuid: string) {
    if (!deploymentUuid || !appUuid) {
      throw new HttpException({ success: false, error: 'deploymentUuid and appUuid required' }, HttpStatus.BAD_REQUEST);
    }
    return this.deploy.status(deploymentUuid, appUuid);
  }

  @Post('vercel/custom-domain')
  @UseGuards(AuthGuard)
  async addCustomDomain(@CurrentUser() user: User, @Body() body: { projectId?: string; domain?: string }) {
    const domain = this.parseCustomDomain(body.domain);
    await this.entitlements.assertFeature(user.id, 'custom_domain');
    return this.addVercelCustomDomain(user.id, body.projectId, domain);
  }

  @Post('vercel/custom-domain/verify')
  @UseGuards(AuthGuard)
  async verifyCustomDomain(@CurrentUser() user: User, @Body() body: { projectId?: string; domain?: string }) {
    const domain = this.parseCustomDomain(body.domain);
    await this.entitlements.assertFeature(user.id, 'custom_domain');
    return this.verifyVercelCustomDomain(user.id, body.projectId, domain);
  }

  // ---------------------------------------------------------------------------
  // Provider-agnostic custom domain (branches on DEPLOY_PROVIDER)
  // ---------------------------------------------------------------------------

  /**
   * POST /api/deploy/custom-domain { projectId, domain }
   * 'vercel' provider → same as /api/vercel/custom-domain.
   * Self-hosted ('docker' | 'openhost') → persist the domain on the projects row
   * (the deploy runner adds it to the site's routed domains on the next deploy)
   * and return the DNS A-record instructions pointing at this server's public IP.
   */
  @Post('deploy/custom-domain')
  @UseGuards(AuthGuard)
  async deployAddCustomDomain(@CurrentUser() user: User, @Body() body: { projectId?: string; domain?: string }) {
    const domain = this.parseCustomDomain(body.domain);
    await this.entitlements.assertFeature(user.id, 'custom_domain');

    if (this.deploy.activeProvider === 'vercel') {
      return this.addVercelCustomDomain(user.id, body.projectId, domain);
    }

    if (!body.projectId) {
      throw new HttpException({ success: false, error: 'projectId required' }, HttpStatus.BAD_REQUEST);
    }
    const { data } = await this.supabase.admin
      .from('projects')
      .update({ custom_domain: domain })
      .eq('id', body.projectId)
      .eq('user_id', user.id)
      .select('id');
    if (!data || data.length === 0) {
      throw new HttpException({ success: false, error: 'Project not found' }, HttpStatus.NOT_FOUND);
    }

    const ip = await this.resolveSitePublicIp();
    if (!ip) {
      throw new HttpException(
        { success: false, error: 'Server public IP is not configured (set SITE_PUBLIC_IP)' },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    const labels = domain.split('.');
    // Naive apex check (example.com → '@', app.example.com → 'app'); multi-part
    // TLDs like example.co.uk yield 'example' — acceptable for instructions.
    const name = labels.length > 2 ? labels.slice(0, -2).join('.') : '@';
    return {
      success: true,
      domain,
      records: [{ type: 'A' as const, name, value: ip }],
      misconfigured: true,
    };
  }

  /**
   * POST /api/deploy/custom-domain/verify { projectId, domain }
   * 'vercel' provider → same as /api/vercel/custom-domain/verify.
   * Self-hosted ('docker' | 'openhost') → resolve the domain's A/AAAA records
   * and compare against this server's public IP. Limits: DNS propagation delay
   * means a freshly created record can fail for minutes; from inside a NAT the
   * public IP may not hairpin back, but verification is DNS-based so that does
   * not affect the result — only the comparison with SITE_PUBLIC_IP matters.
   */
  @Post('deploy/custom-domain/verify')
  @UseGuards(AuthGuard)
  async deployVerifyCustomDomain(@CurrentUser() user: User, @Body() body: { projectId?: string; domain?: string }) {
    const domain = this.parseCustomDomain(body.domain);
    await this.entitlements.assertFeature(user.id, 'custom_domain');

    if (this.deploy.activeProvider === 'vercel') {
      return this.verifyVercelCustomDomain(user.id, body.projectId, domain);
    }

    const expectedIp = await this.resolveSitePublicIp();
    if (!expectedIp) {
      return { success: true, domain, verified: false };
    }
    const [v4, v6] = await Promise.all([
      dns.promises.resolve4(domain).catch(() => [] as string[]),
      dns.promises.resolve6(domain).catch(() => [] as string[]),
    ]);
    const verified = [...v4, ...v6].includes(expectedIp);
    return { success: true, domain, verified };
  }

  // ---------------------------------------------------------------------------
  // User-supplied Supabase (sandbox) — unrelated to GitHub/Vercel
  // ---------------------------------------------------------------------------

  @Post('integrations/user-supabase/connect')
  @UseGuards(AuthGuard)
  async connectUserSupabase(@CurrentUser() user: User, @Query('sandboxId') sandboxId: string, @Body() body: { supabaseUrl?: string; supabaseAnonKey?: string }) {
    if (!sandboxId || !body.supabaseUrl) {
      throw new HttpException({ success: false, error: 'sandboxId and supabaseUrl required' }, HttpStatus.BAD_REQUEST);
    }
    await this.entitlements.assertFeature(user.id, 'db_integration');
    const envContent = `VITE_SUPABASE_URL=${body.supabaseUrl}\nVITE_SUPABASE_ANON_KEY=${body.supabaseAnonKey ?? ''}\n`;
    await this.e2b.writeFile(sandboxId, '.env', envContent);
    return { success: true, message: 'Connected' };
  }

  @Get('integrations/user-supabase/status')
  @UseGuards(AuthGuard)
  async userSupabaseStatus(@Query('sandboxId') sandboxId: string) {
    if (!sandboxId) throw new HttpException({ success: false, error: 'sandboxId required' }, HttpStatus.BAD_REQUEST);
    const files = await this.e2b.readFiles(sandboxId);
    const env = files.files['.env'] ?? '';
    const match = env.match(/VITE_SUPABASE_URL=(.+)/);
    return { connected: !!match, supabaseUrl: match?.[1]?.trim() ?? null };
  }

  @Post('integrations/user-supabase/disconnect')
  @UseGuards(AuthGuard)
  async disconnectUserSupabase(@Query('sandboxId') sandboxId: string) {
    if (!sandboxId) throw new HttpException({ success: false, error: 'sandboxId required' }, HttpStatus.BAD_REQUEST);
    await this.e2b.writeFile(sandboxId, '.env', '');
    return { success: true, message: 'Disconnected' };
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private parseCookie(cookieHeader: string, name: string): string | undefined {
    const match = cookieHeader.match(new RegExp(`(?:^|;)\\s*${name}=([^;]+)`));
    return match ? decodeURIComponent(match[1]) : undefined;
  }

  private parseCustomDomain(domain?: string): string {
    const normalized = (domain ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!normalized || !CUSTOM_DOMAIN_REGEX.test(normalized)) {
      throw new HttpException(
        { success: false, error: 'A valid domain is required (e.g. app.example.com)' },
        HttpStatus.BAD_REQUEST,
      );
    }
    return normalized;
  }

  /**
   * Resolve the Vercel project id for one of the user's AI-Website projects.
   * Same identification pattern as /api/vercel/deploy: body.projectId is the
   * AI-Website project UUID; the linked Vercel project id was persisted to
   * `vercel_project_id` by the deploy flow.
   */
  private async resolveVercelProjectId(userId: string, projectId?: string): Promise<string> {
    if (!projectId) {
      throw new HttpException({ success: false, error: 'projectId required' }, HttpStatus.BAD_REQUEST);
    }
    const { data } = await this.supabase.admin
      .from('projects')
      .select('vercel_project_id')
      .eq('id', projectId)
      .eq('user_id', userId)
      .maybeSingle();
    const vercelProjectId = (data as { vercel_project_id?: string | null } | null)?.vercel_project_id;
    if (!vercelProjectId) {
      throw new HttpException(
        { success: false, error: 'Project is not deployed to Vercel yet' },
        HttpStatus.BAD_REQUEST,
      );
    }
    return vercelProjectId;
  }

  /**
   * Attach a custom domain to the project's Vercel deployment and return the
   * DNS records Vercel expects. Shared by /api/vercel/custom-domain and the
   * vercel branch of /api/deploy/custom-domain — response shape is fixed.
   */
  private async addVercelCustomDomain(userId: string, projectId: string | undefined, domain: string) {
    const vercelProjectId = await this.resolveVercelProjectId(userId, projectId);
    const added = await this.vercel.addDomain(vercelProjectId, domain);
    if (!added.success) {
      throw new HttpException({ success: false, error: added.error || 'Could not add domain' }, HttpStatus.BAD_GATEWAY);
    }

    const config = await this.vercel.getDomainConfig(domain);
    return {
      success: true,
      domain,
      records: config.records,
      misconfigured: config.misconfigured ?? true,
    };
  }

  /** Shared by /api/vercel/custom-domain/verify and the vercel branch of /api/deploy/custom-domain/verify. */
  private async verifyVercelCustomDomain(userId: string, projectId: string | undefined, domain: string) {
    const vercelProjectId = await this.resolveVercelProjectId(userId, projectId);
    const result = await this.vercel.verifyDomain(vercelProjectId, domain);
    if (!result.success) {
      throw new HttpException({ success: false, error: result.error || 'Could not verify domain' }, HttpStatus.BAD_GATEWAY);
    }
    return { success: true, domain, verified: result.verified };
  }

  /**
   * Public IP self-hosted users must point their A record at. Resolution order:
   * SITE_PUBLIC_IP env first; otherwise a best-effort DNS lookup of
   * DEPLOY_BASE_DOMAIN. Returns null when neither yields an address.
   */
  private async resolveSitePublicIp(): Promise<string | null> {
    const fromEnv = process.env.SITE_PUBLIC_IP?.trim();
    if (fromEnv) return fromEnv;
    const baseDomain = env().deployBaseDomain;
    if (!baseDomain || baseDomain === 'localhost') return null;
    const addresses = await dns.promises.resolve4(baseDomain).catch(() => [] as string[]);
    return addresses[0] ?? null;
  }

  private async resolveGithubTokens(
    userId: string,
  ): Promise<{ accessToken?: string; refreshToken?: string; loadedFromDb: boolean }> {
    // Tokens live only in the encrypted DB copy now; the legacy github_access /
    // github_refresh cookies are no longer set or read.
    const stored = await this.tokens.get(userId, GITHUB_PROVIDER);
    if (stored) {
      return { accessToken: stored.accessToken, refreshToken: stored.refreshToken, loadedFromDb: true };
    }
    return { loadedFromDb: false };
  }
}
