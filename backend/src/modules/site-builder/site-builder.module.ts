import { Module } from '@nestjs/common';
import { SiteStudioService } from './site-studio.service';
import { SiteDomainsService } from './site-domains.service';
import { PublicSiteCatalogController, SiteStudioController } from './site-studio.controller';
import {
  CustomDomainCatchAllController,
  PublicSiteHostingController,
} from './site-hosting.controller';

@Module({
  providers: [SiteStudioService, SiteDomainsService],
  controllers: [
    PublicSiteCatalogController,
    SiteStudioController,
    PublicSiteHostingController,
    CustomDomainCatchAllController,
  ],
  exports: [SiteStudioService, SiteDomainsService],
})
export class SiteBuilderModule {}
