import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { AuthGuard } from '@/common/guards/auth.guard';
import { CurrentUser } from '@/common/decorators/user.decorator';
import { User } from '@/types';
import { SiteStudioService } from './site-studio.service';
import { SiteDomainsService } from './site-domains.service';
import { StructuredSitePatch } from './site-studio.service';
import { PrismaService } from '@/lib/prisma.service';
import { env } from '@/config/env';

@Controller('api')
export class PublicSiteCatalogController {
  constructor(private readonly studio: SiteStudioService) {}

  @Get('site-builder/catalog')
  async catalog() {
    return { sectors: this.studio.sectors, palettes: this.studio.palettes, currency: 'XOF', country: 'BF', provider: 'yengapay' };
  }
}

@Controller('api')
@UseGuards(AuthGuard)
export class SiteStudioController {
  constructor(
    private readonly studio: SiteStudioService,
    private readonly domains: SiteDomainsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('site-builder/sites')
  async mySites(@CurrentUser() user: User) {
    const rows = await this.listSites(user.id);
    return { sites: rows };
  }

  private async listSites(userId: string) {
    const projects = await this.prisma.projects.findMany({
      where: { user_id: userId, framework: 'aiw-site' },
      orderBy: { updated_at: 'desc' },
      take: 100,
      select: { id: true, name: true, site_slug: true, custom_domain: true, status: true, updated_at: true, created_at: true },
    });
    const blueprints = await this.prisma.site_blueprints.findMany({
      where: { user_id: userId },
      select: { project_id: true, published_version: true, published_at: true },
    });
    const bMap = new Map(blueprints.map((b) => [b.project_id, b]));
    return projects.map((p) => {
      const b = bMap.get(p.id);
      const slug = p.site_slug || p.id;
      return {
        id: p.id,
        name: p.name,
        slug: p.site_slug,
        customDomain: p.custom_domain,
        status: p.status,
        url: `${env().publicApiUrl}/sites/${slug}`,
        studioUrl: `/studio/${p.id}`,
        publishedVersion: b?.published_version ?? 0,
        publishedAt: b?.published_at ?? null,
        updatedAt: p.updated_at,
      };
    });
  }

  @Post('site-builder/generate')
  async generateJson(@CurrentUser() user: User, @Body() body: { prompt?: string; sector?: string }) {
    const result = await this.studio.startGeneration(user.id, body.prompt ?? '', body.sector);
    return { ok: true, ...result };
  }

  @Post('site-builder/generate/stream')
  async generateStream(
    @CurrentUser() user: User,
    @Body() body: { prompt?: string; sector?: string },
    @Res() res: Response,
  ) {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const send = (event: string, data: unknown) => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    // Keep connection alive through reverse proxies during model calls.
    const heartbeat = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) res.write(`: ping ${Date.now()}\n\n`);
    }, 10_000);

    try {
      await this.studio.startGeneration(user.id, body.prompt ?? '', body.sector, send);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Échec de la génération';
      const status = (err as { getStatus?: () => number })?.getStatus?.() ?? 500;
      send('error', { error: message, status });
    } finally {
      clearInterval(heartbeat);
      if (!res.writableEnded) res.end();
    }
  }

  @Get('projects/:projectId/site')
  async state(@CurrentUser() user: User, @Param('projectId') projectId: string) {
    return this.studio.getStudioState(user.id, projectId);
  }

  @Get('projects/:projectId/site/preview')
  async preview(@CurrentUser() user: User, @Param('projectId') projectId: string, @Query('path') path?: string) {
    return this.studio.getDraftPreview(user.id, projectId, path || '/');
  }

  @Post('projects/:projectId/site/chat')
  async chat(@CurrentUser() user: User, @Param('projectId') projectId: string, @Body() body: { message?: string; publish?: boolean }) {
    return this.studio.editSite(user.id, projectId, body.message ?? '', body.publish);
  }

  @Patch('projects/:projectId/site/content')
  async content(@CurrentUser() user: User, @Param('projectId') projectId: string, @Body() body: StructuredSitePatch) {
    return this.studio.updateContent(user.id, projectId, body ?? {});
  }

  @Post('projects/:projectId/site/publish')
  async publish(@CurrentUser() user: User, @Param('projectId') projectId: string) {
    return this.studio.publish(user.id, projectId);
  }

  @Post('projects/:projectId/site/rollback')
  async rollback(@CurrentUser() user: User, @Param('projectId') projectId: string, @Body() body: { version?: number }) {
    return this.studio.rollback(user.id, projectId, Number(body.version ?? 0));
  }

  @Post('projects/:projectId/site/slug')
  async slug(@CurrentUser() user: User, @Param('projectId') projectId: string, @Body() body: { slug?: string }) {
    return this.studio.updateSlug(user.id, projectId, body.slug ?? '');
  }

  @Post('projects/:projectId/site/assets')
  async uploadAsset(@CurrentUser() user: User, @Param('projectId') projectId: string, @Body() body: { dataUrl?: string }) {
    return this.studio.saveSiteAsset(user.id, projectId, body.dataUrl ?? '');
  }

  @Get('site-builder/domain-availability')
  async availability(@Query('domain') domain: string) {
    return this.domains.checkAvailability(domain ?? '');
  }

  @Get('projects/:projectId/domains')
  async listDomains(@CurrentUser() user: User, @Param('projectId') projectId: string) {
    return this.domains.listDomains(user.id, projectId);
  }

  @Post('projects/:projectId/domains')
  async addDomain(@CurrentUser() user: User, @Param('projectId') projectId: string, @Body() body: { domain?: string; includeWww?: boolean }) {
    return this.domains.addDomain(user.id, projectId, body.domain ?? '', body.includeWww !== false);
  }

  @Post('projects/:projectId/domains/:domainId/verify')
  async verifyDomain(@CurrentUser() user: User, @Param('projectId') projectId: string, @Param('domainId') domainId: string) {
    return this.domains.verifyDomain(user.id, projectId, domainId);
  }

  @Post('projects/:projectId/domains/:domainId/primary')
  async primaryDomain(@CurrentUser() user: User, @Param('projectId') projectId: string, @Param('domainId') domainId: string) {
    return this.domains.setPrimary(user.id, projectId, domainId);
  }

  @Delete('projects/:projectId/domains/:domainId')
  async removeDomain(@CurrentUser() user: User, @Param('projectId') projectId: string, @Param('domainId') domainId: string) {
    return this.domains.removeDomain(user.id, projectId, domainId);
  }
}
