import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { promises as dns } from 'node:dns';
import { domainToASCII } from 'node:url';
import { PrismaService } from '@/lib/prisma.service';
import { EntitlementsService } from '@/modules/billing/entitlements.service';
import { env, isLocalPostgresEnabled } from '@/config/env';
import { Prisma } from '@prisma/client';

const HOSTNAME_RE = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const SECOND_LEVEL_BF = new Set(['com.bf', 'org.bf', 'net.bf', 'edu.bf', 'gov.bf', 'gouv.bf', 'asso.bf', 'co.bf']);

function rootRegistrableDomain(hostname: string): string {
  const parts = hostname.split('.');
  if (parts.length <= 2) return hostname;
  const lastTwo = parts.slice(-2).join('.');
  if (SECOND_LEVEL_BF.has(lastTwo)) return parts.slice(-3).join('.');
  return lastTwo;
}

function sanitizeHostname(input: string): string {
  const raw = (input || '').trim().toLowerCase();
  if (!raw) {
    throw new HttpException({ success: false, error: 'Veuillez saisir un nom de domaine.' }, HttpStatus.BAD_REQUEST);
  }
  let host: string;
  try {
    const u = new URL(raw.includes('://') ? raw : `https://${raw}`);
    host = u.hostname.replace(/\.$/, '');
  } catch {
    throw new HttpException({ success: false, error: 'Format de domaine invalide.' }, HttpStatus.BAD_REQUEST);
  }
  const ascii = domainToASCII(host).toLowerCase();
  if (!ascii || !HOSTNAME_RE.test(ascii)) {
    throw new HttpException(
      { success: false, error: 'Domaine invalide. Exemple : maboutique.bf ou boutique-exemple.com (sans espace).' },
      HttpStatus.BAD_REQUEST,
    );
  }
  return ascii;
}

export interface DnsCheckRow {
  type: 'A' | 'CNAME' | 'TXT';
  name: string;
  fqdn: string;
  expected: string;
  found: string[];
  ok: boolean;
  purpose: string;
}

@Injectable()
export class SiteDomainsService {
  private readonly logger = new Logger(SiteDomainsService.name);
  private readonly hostCache = new Map<string, { projectId: string | null; expiresAt: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
  ) {}

  private expectedIp(): string | null {
    const explicit = (process.env.SITE_PUBLIC_IP || '').trim();
    if (explicit) return explicit;
    return isLocalPostgresEnabled() ? '127.0.0.1' : null;
  }

  private cnameTarget(): string {
    return (process.env.DEPLOY_CNAME_TARGET || env().deployBaseDomain || 'localhost').replace(/\.$/, '').toLowerCase();
  }

  private expectedRecords(hostname: string, token: string) {
    const parts = hostname.split('.');
    const sub = parts.length > 2 ? parts.slice(0, -2).join('.') : (parts.length === 3 ? parts[0] : '');
    const subLabel = parts.length === 2 ? '@' : parts[0];
    const ip = this.expectedIp();
    const cname = this.cnameTarget();
    const rootDomain = rootRegistrableDomain(hostname);
    const txtFqdn = `_aiwebsite-verify.${rootDomain}`;

    const records: DnsCheckRow[] = [
      {
        type: 'A',
        name: subLabel,
        fqdn: hostname,
        expected: ip || cname,
        found: [],
        ok: false,
        purpose: 'Envoie les visiteurs du domaine vers nos serveurs d’hébergement',
      },
      {
        type: 'TXT',
        name: txtFqdn.replace(`.${rootDomain}`, '') || '@',
        fqdn: txtFqdn,
        expected: token,
        found: [],
        ok: false,
        purpose: 'Prouve que vous êtes bien propriétaire de ce domaine (TXT)',
      },
    ];

    // For www / subdomains, recommend CNAME as primary routing record (cleaner when server IP changes).
    if (parts.length > 2 || hostname.startsWith('www.')) {
      records[0] = {
        type: 'CNAME',
        name: subLabel,
        fqdn: hostname,
        expected: cname,
        found: [],
        ok: false,
        purpose: 'Relie ce sous-domaine (ex. www) à notre plateforme d’hébergement',
      };
    }

    return { records, rootDomain, ip, cname, txtFqdn };
  }

  private registrarOptions(hostname: string) {
    const isBf = hostname.endsWith('.bf');
    return {
      isBf,
      registrars: [
        {
          name: 'Afriregister Burkina Faso',
          url: 'https://afriregister.bf/',
          note: 'Registrar local à Ouagadougou — domaines .bf et internationaux, paiement local.',
        },
        {
          name: 'ARCEP / NIC .bf (registre officiel)',
          url: 'https://www.arcep.bf/noms-de-domaine/',
          note: 'Informations officielles sur l’enregistrement d’un domaine en .bf (ou www.nic.bf).',
        },
        {
          name: 'OVHcloud',
          url: `https://www.ovhcloud.com/fr/domains/`,
          note: 'Domaines .com, .net, .org… — paiement carte bancaire.',
        },
        {
          name: 'Namecheap',
          url: `https://www.namecheap.com/domains/registration/results/?domain=${encodeURIComponent(hostname)}`,
          note: 'Recherche directe du domaine sur Namecheap (.com, .net, .org).',
        },
      ],
    };
  }

  async checkAvailability(rawInput: string) {
    const hostname = sanitizeHostname(rawInput);
    const { registrars } = this.registrarOptions(hostname);
    let available: boolean | null = null;
    let note = '';
    let registrar: string | null = null;

    const tld = hostname.split('.').pop() || '';
    const endpoints = [
      `https://rdap.org/domain/${encodeURIComponent(hostname)}`,
      ...(tld === 'com'
        ? [`https://rdap.verisign.com/com/v1/domain/${encodeURIComponent(hostname)}`]
        : tld === 'net'
          ? [`https://rdap.verisign.com/net/v1/domain/${encodeURIComponent(hostname)}`]
          : tld === 'org'
            ? [`https://rdap.publicinterestregistry.org/rdap/domain/${encodeURIComponent(hostname)}`]
            : []),
    ];
    let resolved = false;
    for (const endpoint of endpoints) {
      if (resolved) break;
      try {
        const res = await fetch(endpoint, {
          method: 'GET',
          headers: { Accept: 'application/rdap+json, application/json' },
          signal: AbortSignal.timeout(6_000),
          redirect: 'follow',
        });
        if (res.status === 404) {
          available = true;
          note = 'Ce domaine semble libre (non enregistré d’après le registre RDAP). Vérifiez le tarif final chez le registrar.';
          resolved = true;
        } else if (res.ok) {
          available = false;
          note = 'Ce domaine est déjà enregistré par quelqu’un d’autre. Essayez une variante (ex. ajoutez "bf", "shop" ou "ouaga").';
          try {
            const data = (await res.json()) as { registrar?: string };
            if (data.registrar) registrar = data.registrar;
          } catch {
            // optional field
          }
          resolved = true;
        }
      } catch {
        // try next RDAP endpoint
      }
    }
    if (!resolved) {
      note = `Vérification automatique non disponible pour .${tld} depuis ce réseau. Recherchez le domaine directement chez Afriregister, ARCEP/NIC .bf ou OVHcloud ci-dessous.`;
    }

    return { domain: hostname, available, note, registrar, ...this.registrarOptions(hostname), registrars };
  }

  private async assertOwner(userId: string, projectId: string) {
    const project = await this.prisma.projects.findFirst({
      where: { id: projectId, user_id: userId },
      select: { id: true, site_slug: true, custom_domain: true },
    });
    if (!project) throw new HttpException({ success: false, error: 'Site introuvable.' }, HttpStatus.NOT_FOUND);
    return project;
  }

  async listDomains(userId: string, projectId: string) {
    const project = await this.assertOwner(userId, projectId);
    const domains = await this.prisma.project_domains.findMany({
      where: { project_id: projectId },
      orderBy: [{ is_primary: 'desc' }, { created_at: 'asc' }],
    });
    return { project: { id: projectId, customDomain: project.custom_domain, slug: project.site_slug }, domains };
  }

  async addDomain(userId: string, projectId: string, rawInput: string, includeWww = true) {
    await this.entitlements.assertFeature(userId, 'custom_domain');
    await this.assertOwner(userId, projectId);
    const hostname = sanitizeHostname(rawInput);
    const token = `aiw-${randomBytes(14).toString('hex')}`;

    const domainsToAdd: string[] = [hostname];
    if (includeWww && hostname.startsWith('www.') === false && hostname.split('.').length === 2) {
      domainsToAdd.push(`www.${hostname}`);
    }

    // Validate conflicts before inserting anything.
    for (const h of domainsToAdd) {
      const existing = await this.prisma.project_domains.findUnique({ where: { hostname: h } });
      if (existing && existing.project_id !== projectId) {
        throw new HttpException(
          { success: false, error: `Le domaine ${h} est déjà relié à un autre site sur notre plateforme.` },
          HttpStatus.CONFLICT,
        );
      }
    }

    const created: Array<Prisma.project_domainsGetPayload<Record<string, never>> & { expectedRecords: DnsCheckRow[] }> = [];
    for (const h of domainsToAdd) {
      const perDomain = this.expectedRecords(h, token);
      const row = await this.prisma.project_domains.upsert({
        where: { hostname: h },
        create: {
          project_id: projectId,
          user_id: userId,
          hostname: h,
          status: 'pending_dns',
          verification_token: token,
          dns_records: perDomain.records as unknown as Prisma.InputJsonValue,
          is_primary: h === hostname,
        },
        update: { updated_at: new Date() },
      });
      created.push({ ...row, expectedRecords: perDomain.records });
    }

    await this.prisma.project_domains.updateMany({
      where: { project_id: projectId, hostname: { not: hostname } },
      data: { is_primary: false },
    });

    this.invalidateHostCache();
    return {
      ok: true,
      primaryDomain: created.find((d) => d.hostname === hostname) ?? created[0],
      domains: created,
      instructions: this.buildInstructions(created[0]),
    };
  }

  private buildInstructions(firstDomain: { hostname: string; dns_records?: unknown; verification_token: string }) {
    return {
      stepsFr: [
        `Ouvrez le panneau DNS de votre registrar (là où vous avez acheté ${firstDomain.hostname} — ex. Afriregister, OVH, Cloudflare, NIC.bf).`,
        'Ajoutez l’enregistrement A ou CNAME indiqué dans le tableau ci-dessous (supprimez l’ancien parking/domaines par défaut si nécessaire).',
        'Pour une vérification immédiate même pendant la migration, ajoutez aussi l’enregistrement TXT de vérification indiqué.',
        'Cliquez sur « Vérifier le DNS » ici. La propagation peut prendre de 5 minutes à quelques heures selon le TTL.',
      ],
      sslNote: 'Le certificat HTTPS (Let’s Encrypt) est généré automatiquement par le proxy de production (Caddy / nginx certbot) une fois le domaine pointé sur le serveur. En local de développement, le site est servi immédiatement en HTTP.',
      cnameTarget: this.cnameTarget(),
      serverIp: this.expectedIp(),
    };
  }

  private async runDnsChecks(row: {
    hostname: string;
    verification_token: string;
  }): Promise<{ verified: boolean; checks: DnsCheckRow[] }> {


    const queryDns = async (name: string, kind: 'A' | 'CNAME' | 'TXT'): Promise<string[]> => {
      const typeCode = kind === 'A' ? 1 : kind === 'CNAME' ? 5 : 16;
      // DNS-over-HTTPS avoids ISP / proxy fake-IP resolvers returning 198.18.x.x answers.
      const endpoints = [
        `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${typeCode}`,
        `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${typeCode}`,
      ];
      for (const url of endpoints) {
        try {
          const res = await fetch(url, { headers: { Accept: 'application/dns-json' }, signal: AbortSignal.timeout(6_000) });
          if (!res.ok) continue;
          const json = (await res.json()) as { Answer?: Array<{ type?: number; data?: unknown }> };
          if (!Array.isArray(json.Answer)) return [];
          const out: string[] = [];
          for (const ans of json.Answer) {
            if (ans.type !== typeCode || typeof ans.data !== 'string') continue;
            const cleaned = kind === 'TXT' ? ans.data.replace(/^"|"$/g, '').replace(/"\s*"/g, '') : ans.data;
            out.push(cleaned);
          }
          return out;
        } catch {
          // try next resolver
        }
      }
      // Offline fallback: system resolver
      try {
        if (kind === 'A') return await dns.resolve4(name);
        if (kind === 'CNAME') return await dns.resolveCname(name);
        const rows = await dns.resolveTxt(name);
        return rows.map((parts) => parts.join(''));
      } catch {
        return [];
      }
    };

    const txtFqdn = `_aiwebsite-verify.${rootRegistrableDomain(row.hostname)}`;
    const [aRecords, cnameRecords, txtRecords, targetA] = await Promise.all([
      queryDns(row.hostname, 'A'),
      queryDns(row.hostname, 'CNAME'),
      queryDns(txtFqdn, 'TXT'),
      queryDns(this.cnameTarget(), 'A'),
    ]);

    const expectedIps = new Set([...(this.expectedIp() ? [this.expectedIp()!] : []), ...targetA]);
    const cnameLower = this.cnameTarget().toLowerCase();

    const aOk = aRecords.some((ip) => (this.expectedIp() ? ip === this.expectedIp() : expectedIps.has(ip)));
    const cnameOk = cnameRecords.some((c) => c.toLowerCase().replace(/\.$/, '') === cnameLower);
    const txtOk = txtRecords.some((t) => t.includes(row.verification_token));

    const checks: DnsCheckRow[] = [
      {
        type: 'A',
        name: row.hostname.startsWith('www.') || row.hostname.split('.').length > 2 ? 'sous-domaine' : '@',
        fqdn: row.hostname,
        expected: this.expectedIp() || this.cnameTarget(),
        found: aRecords,
        ok: aOk,
        purpose: 'Adresse IP de notre serveur (alternative valide au CNAME)',
      },
      {
        type: 'CNAME',
        name: row.hostname.split('.')[0],
        fqdn: row.hostname,
        expected: this.cnameTarget(),
        found: cnameRecords,
        ok: cnameOk,
        purpose: 'Relie ce nom à notre domaine d’hébergement (ou utilisez un enregistrement A)',
      },
      {
        type: 'TXT',
        name: txtFqdn.replace(`.${rootRegistrableDomain(row.hostname)}`, ''),
        fqdn: txtFqdn,
        expected: row.verification_token,
        found: txtRecords,
        ok: txtOk,
        purpose: 'Prouve que vous êtes bien propriétaire de ce domaine (TXT)',
      },
    ];

    // Verified if ANY valid ownership/routing path succeeds: A to server IP, CNAME to platform, or TXT token.
    const verified = aOk || cnameOk || txtOk;
    return { verified, checks };
  }

  async verifyDomain(userId: string, projectId: string, domainId: string) {
    await this.assertOwner(userId, projectId);
    const row = await this.prisma.project_domains.findFirst({ where: { id: domainId, project_id: projectId } });
    if (!row) throw new HttpException({ success: false, error: 'Domaine introuvable.' }, HttpStatus.NOT_FOUND);

    const result = await this.runDnsChecks(row);
    const now = new Date();

    if (result.verified) {
      const sslStatus = isLocalPostgresEnabled() ? 'local_http' : row.ssl_status === 'active' ? 'active' : 'provisioning';
      const updated = await this.prisma.$transaction(async (tx) => {
        await tx.project_domains.updateMany({ where: { project_id: projectId }, data: { is_primary: false } });
        const d = await tx.project_domains.update({
          where: { id: row.id },
          data: {
            dns_verified: true,
            status: 'active',
            ssl_status: sslStatus,
            is_primary: true,
            verified_at: row.verified_at ?? now,
            last_checked_at: now,
            dns_records: result.checks as unknown as Prisma.InputJsonValue,
            updated_at: now,
          },
        });
        await tx.projects.update({ where: { id: projectId }, data: { custom_domain: row.hostname, updated_at: now } });
        return d;
      });
      this.invalidateHostCache();
      return {
        ok: true,
        verified: true,
        domain: updated,
        checks: result.checks,
        siteUrl: `${isLocalPostgresEnabled() ? 'http' : 'https'}://${row.hostname}`,
        message: `${row.hostname} est vérifié et sert maintenant votre site.`,
      };
    }

    const updated = await this.prisma.project_domains.update({
      where: { id: row.id },
      data: {
        last_checked_at: now,
        dns_records: result.checks as unknown as Prisma.InputJsonValue,
        updated_at: now,
      },
    });

    return {
      ok: true,
      verified: false,
      domain: updated,
      checks: result.checks,
      message: 'Domaine pas encore propagé. Vérifiez les enregistrements DNS indiqués chez votre registrar puis réessayez dans quelques minutes.',
    };
  }

  async setPrimary(userId: string, projectId: string, domainId: string) {
    await this.assertOwner(userId, projectId);
    const row = await this.prisma.project_domains.findFirst({ where: { id: domainId, project_id: projectId, dns_verified: true } });
    if (!row) throw new HttpException({ success: false, error: 'Vérifiez d’abord ce domaine avant de le définir principal.' }, HttpStatus.BAD_REQUEST);
    await this.prisma.$transaction([
      this.prisma.project_domains.updateMany({ where: { project_id: projectId }, data: { is_primary: false } }),
      this.prisma.project_domains.update({ where: { id: domainId }, data: { is_primary: true } }),
      this.prisma.projects.update({ where: { id: projectId }, data: { custom_domain: row.hostname } }),
    ]);
    this.invalidateHostCache();
    return { ok: true, hostname: row.hostname };
  }

  async removeDomain(userId: string, projectId: string, domainId: string) {
    await this.assertOwner(userId, projectId);
    const row = await this.prisma.project_domains.findFirst({ where: { id: domainId, project_id: projectId } });
    if (!row) throw new HttpException({ success: false, error: 'Domaine introuvable.' }, HttpStatus.NOT_FOUND);
    await this.prisma.$transaction(async (tx) => {
      await tx.project_domains.delete({ where: { id: domainId } });
      if (row.is_primary) {
        await tx.projects.updateMany({ where: { id: projectId, custom_domain: row.hostname }, data: { custom_domain: null } });
      }
    });
    this.invalidateHostCache();
    return { ok: true };
  }

  invalidateHostCache(): void {
    this.hostCache.clear();
  }

  /** Resolve an incoming HTTP Host header to a published site project id (or null). */
  async resolveHostToProject(hostHeader: string | undefined): Promise<string | null> {
    const host = (hostHeader || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
    if (!host || host === 'localhost' || host === '127.0.0.1') return null;

    const cached = this.hostCache.get(host);
    if (cached && cached.expiresAt > Date.now()) return cached.projectId;

    let projectId: string | null = null;

    const domainRow = await this.prisma.project_domains.findUnique({
      where: { hostname: host },
      select: { project_id: true, status: true, dns_verified: true, project: { select: { site_slug: true, site_blueprint: { select: { published_version: true } } } } },
    });
    if (domainRow && domainRow.dns_verified && domainRow.status === 'active' && domainRow.project.site_blueprint && domainRow.project.site_blueprint.published_version > 0) {
      projectId = domainRow.project_id;
    } else {
      const baseDomain = (env().deployBaseDomain || '').toLowerCase().replace(/^\.+|\.+$/g, '');
      if (baseDomain && baseDomain !== 'localhost' && host.endsWith(`.${baseDomain}`)) {
        const sub = host.slice(0, -(baseDomain.length + 1));
        if (sub && !sub.includes('.') && sub !== 'www') {
          const proj = await this.prisma.projects.findFirst({
            where: { site_slug: sub, site_blueprint: { is: { published_version: { gt: 0 } } } },
            select: { id: true },
          });
          projectId = proj?.id ?? null;
        }
      }
    }

    this.hostCache.set(host, { projectId, expiresAt: Date.now() + 8_000 });
    return projectId;
  }
}
