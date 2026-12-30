import { Controller, Get, Next, Param, Req, Res } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { env } from '@/config/env';
import { SiteStudioService, normalizeRequestedPath } from './site-studio.service';
import { SiteDomainsService } from './site-domains.service';
import { PrismaService } from '@/lib/prisma.service';

function setPublicSiteHeaders(res: Response, extraCache = false): void {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', extraCache ? 'public, max-age=20, stale-while-revalidate=60' : 'no-store');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self' https: http: data:; img-src 'self' https: http: data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' https: http:; frame-ancestors 'self' https: http://localhost:* http://127.0.0.1:*",
  );
}

function requestOrigin(req: Request): string {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost').split(',')[0].trim();
  return `${proto}://${host}`;
}

function injectBaseAndCanonical(html: string, baseHref: string, currentUrl: string): string {
  return html.replaceAll('__SITE_BASE__', baseHref).replaceAll('__CURRENT_URL__', currentUrl);
}

function renderStandaloneStatusPage(kind: 'payment' | 'order'): string {
  const apiBase = JSON.stringify(env().publicApiUrl);
  const isPayment = kind === 'payment';
  const title = isPayment ? 'Confirmation de paiement' : 'Suivi de commande';
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} — Suivi Mobile Money</title>
<style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#F4F6F5;color:#152526;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;line-height:1.55}
.card{max-width:540px;width:100%;background:#fff;border:1px solid #E2E8E6;border-radius:22px;padding:30px;box-shadow:0 20px 50px -24px rgba(0,0,0,.18)}
h1{font-size:24px;margin:0 0 6px}p{color:#5B6B6B;margin:6px 0 14px}
.badge{display:inline-block;padding:6px 12px;border-radius:999px;font-weight:700;font-size:12.5px;margin-bottom:14px}
.badge-pending{background:#FEF3C7;color:#92400E}.badge-paid{background:#DCFCE7;color:#166534}.badge-fail{background:#FEE2E2;color:#991B1B}.badge-warn{background:#FFEDD5;color:#9A3412}
.icon{width:64px;height:64px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:30px;margin-bottom:16px}
.icon-ok{background:#DCFCE7;color:#15803D}.icon-wait{background:#FEF3C7;color:#B45309}.icon-fail{background:#FEE2E2;color:#DC2626}
.rows{border-top:1px solid #E2E8E6;margin-top:18px;padding-top:12px}
.row{display:flex;justify-content:space-between;gap:12px;padding:7px 0;font-size:14px}.row span:first-child{color:#5B6B6B}.row strong{text-align:right}
.ref{font-family:ui-monospace,monospace;background:#F0F5F4;padding:8px 12px;border-radius:8px;display:inline-block;font-weight:700;margin:8px 0;font-size:13.5px}
input{width:100%;padding:12px 14px;border:1.5px solid #CBD5E1;border-radius:10px;font:inherit;margin-bottom:10px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;background:#0F766E;color:#fff;border:none;border-radius:12px;padding:13px 20px;font-weight:700;text-decoration:none;cursor:pointer;width:100%;font-size:15px;margin-top:8px}
.btn.sec{background:#F1F5F4;color:#0F766E}
.spin{width:44px;height:44px;border:4px solid #FDE68A;border-top-color:#D97706;border-radius:50%;animation:s .9s linear infinite;margin-bottom:14px}
@keyframes s{to{transform:rotate(360deg)}}
.small{font-size:12.5px;color:#64748B;margin-top:14px}
</style>
</head>
<body>
<main class="card" id="app">
  <h1>${title}</h1>
  <p id="lead">Entrez votre référence pour consulter l’état en temps réel.</p>
  <form id="lookup"><input id="ref-input" placeholder="Ex. CMD-BF-…" required><button class="btn" type="submit">Vérifier le statut</button></form>
</main>
<script>
(function(){
  var API_BASE = ${apiBase};
  var app = document.getElementById('app');
  var form = document.getElementById('lookup');
  var input = document.getElementById('ref-input');
  var timer = null;
  var attempts = 0;

  function esc(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
  function fmt(n){ return Math.round(Number(n)||0).toString().replace(/\\B(?=(\\d{3})+(?!\\d))/g,' ') + ' FCFA'; }
  function extractRef(v){
    var raw = String(v || '').trim();
    try { var u = new URL(raw); var q = u.searchParams.get('reference') || u.searchParams.get('ref'); if (q) return q; } catch(e){}
    var m = raw.match(/(?:CMD-BF|MSG-BF|SUB)-[A-Za-z0-9-]+/);
    return m ? m[0] : raw;
  }
  function fromUrl(){
    var q = new URLSearchParams(location.search);
    return extractRef(q.get('reference') || q.get('ref') || q.get('order') || q.get('id') || '');
  }
  function stop(){ if (timer) { clearTimeout(timer); timer = null; } }

  async function poll(ref){
    stop();
    if (!ref) return;
    try {
      var res = await fetch(API_BASE + '/api/public/orders/' + encodeURIComponent(ref) + '/status', { headers: { Accept: 'application/json' } });
      var d = await res.json();
      if (!res.ok) {
        app.innerHTML = '<div class="icon icon-fail">!</div><h1>Commande introuvable</h1><p>' + esc(d.error || 'Vérifiez la référence saisie.') + '</p><button class="btn sec" onclick="location.href=location.pathname">Nouvelle recherche</button>';
        return;
      }
      var status = d.status || '';
      var siteLink = d.siteUrl || './';
      var rowsHtml = '<div class="rows">' +
        '<div class="row"><span>Entreprise</span><strong>' + esc(d.siteName || '') + '</strong></div>' +
        '<div class="row"><span>Montant</span><strong>' + fmt(d.amountXof) + '</strong></div>' +
        (d.paymentMethod === 'mobile_money' ? '<div class="row"><span>Moyen</span><strong>Mobile Money' + (d.paymentSource ? ' (' + esc(d.paymentSource) + ')' : '') + '</strong></div>' : '<div class="row"><span>Règlement</span><strong>Paiement à la livraison</strong></div>') +
        (d.receiptNumber ? '<div class="row"><span>N° de reçu</span><strong>' + esc(d.receiptNumber) + '</strong></div>' : '') +
        '</div><div class="ref">' + esc(d.reference) + '</div>';

      if (status === 'paid') {
        app.innerHTML = '<div class="icon icon-ok">✓</div><span class="badge badge-paid">Paiement confirmé</span><h1>Merci ' + esc(d.customerFirstName || '') + ' !</h1><p>Votre paiement Mobile Money a été vérifié' + (d.isSandbox ? ' (MODE TEST / SANDBOX — aucun argent réel débité)' : '') + '. Le vendeur a été notifié.</p>' + rowsHtml + '<a class="btn" href="' + esc(siteLink) + '">Retourner à la boutique</a><p class="small">Conservez votre numéro de reçu et votre référence pour tout échange avec le marchand.</p>';
        return;
      }
      if (status === 'cod_due') {
        app.innerHTML = '<div class="icon icon-ok">✓</div><span class="badge badge-paid">Commande enregistrée</span><h1>Préparez le paiement à la livraison</h1><p>Aucun paiement en ligne n’a été débité. Vous paierez le montant exact au livreur à la réception.</p>' + rowsHtml + '<a class="btn" href="' + esc(siteLink) + '">Retourner à la boutique</a>';
        return;
      }
      if (status === 'amount_mismatch') {
        app.innerHTML = '<div class="icon icon-wait">!</div><span class="badge badge-warn">Vérification manuelle requise</span><h1>Écart de montant détecté</h1><p>Le montant reçu ne correspond pas au total de la commande. Ne payez pas une deuxième fois : contactez directement le vendeur.</p>' + rowsHtml + '<a class="btn" href="' + esc(siteLink) + '">Retourner à la boutique</a>';
        return;
      }
      if (status === 'failed' || status === 'cancelled') {
        app.innerHTML = '<div class="icon icon-fail">✕</div><span class="badge badge-fail">' + (status === 'cancelled' ? 'Paiement annulé' : 'Paiement non abouti') + '</span><h1>Paiement non confirmé</h1><p>Si de l’argent a quitté votre compte sans validation marchand, vérifiez auprès de votre opérateur Mobile Money ou écrivez au vendeur avant de réessayer.</p>' + rowsHtml + '<a class="btn" href="' + esc(siteLink) + '">Retourner à la boutique pour réessayer</a><button class="btn sec" onclick="location.reload()">Recharger le statut</button>';
        return;
      }

      // pending / unknown -> keep polling
      attempts++;
      app.innerHTML = '<div class="spin"></div><span class="badge badge-pending">Paiement en cours de confirmation</span><h1>' + (${isPayment ? 'true' : 'false'} ? 'Confirmation Mobile Money…' : 'Commande en préparation / confirmation…') + '</h1><p>Vous avez composé votre code sur votre téléphone ? La confirmation YengaPay arrive dans quelques secondes. Ne fermez pas cette page.</p>' + rowsHtml + '<p class="small">Vérification automatique en cours (' + attempts + '/24)…</p><a class="btn sec" href="' + esc(siteLink) + '">Retourner à la boutique (la confirmation continue)</a>';
      if (attempts < 24) timer = setTimeout(function(){ poll(ref); }, 3000);
      else app.innerHTML += '<button class="btn" onclick="location.reload()">Vérifier à nouveau maintenant</button>';
    } catch (e) {
      attempts++;
      if (attempts < 24) timer = setTimeout(function(){ poll(ref); }, 4000);
    }
  }

  form.addEventListener('submit', function(ev){
    ev.preventDefault();
    var ref = extractRef(input.value);
    if (ref) { var u = new URL(location.href); u.searchParams.set('reference', ref); history.replaceState({}, '', u.toString()); attempts = 0; poll(ref); }
  });
  var initial = fromUrl();
  if (initial) { input.value = initial; poll(initial); }
})();
</script>
</body>
</html>`;
}

@Controller()
export class PublicSiteHostingController {
  constructor(
    private readonly studio: SiteStudioService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('sites/payment-return')
  paymentReturn(@Res() res: Response) {
    setPublicSiteHeaders(res);
    return res.send(renderStandaloneStatusPage('payment'));
  }

  @Get('sites/order-status')
  orderStatus(@Res() res: Response) {
    setPublicSiteHeaders(res);
    return res.send(renderStandaloneStatusPage('order'));
  }

  @Get('site-assets/:projectId/:fileName')
  async asset(@Param('projectId') projectId: string, @Param('fileName') fileName: string, @Res() res: Response) {
    const asset = await this.studio.readSiteAsset(projectId, fileName);
    if (!asset) return res.status(404).json({ error: 'Not found' });
    res.setHeader('Content-Type', asset.mime);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(asset.buffer);
  }

  @Get('sites/:slug')
  async siteRoot(@Param('slug') slug: string, @Req() req: Request, @Res() res: Response) {
    return this.servePathSite(slug, req, res);
  }

  @Get('sites/:slug/*path')
  async siteSubPath(@Param('slug') slug: string, @Req() req: Request, @Res() res: Response) {
    return this.servePathSite(slug, req, res);
  }

  private async servePathSite(slugRaw: string, req: Request, res: Response) {
    const slug = decodeURIComponent(slugRaw || '').trim();
    if (slug === 'payment-return' || slug === 'order-status') {
      setPublicSiteHeaders(res);
      return res.send(renderStandaloneStatusPage('payment'));
    }

    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const project = await this.prisma.projects.findFirst({
      where: {
        OR: [...(UUID_RE.test(slug) ? [{ id: slug }] : []), { site_slug: slug }],
        site_blueprint: { is: { published_version: { gt: 0 } } },
      },
      select: { id: true, site_slug: true, user_id: true },
    });
    if (!project) {
      res.status(404).setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.send('<!doctype html><html lang="fr"><meta charset="utf-8"><title>Site introuvable</title><body style="font-family:system-ui;padding:48px;text-align:center"><h1>Site introuvable ou non publié</h1><p>Ce site n’est pas (ou plus) en ligne.</p></body></html>');
    }

    const pathname = new URL(req.originalUrl, 'http://internal.local').pathname;
    const prefix = `/sites/${encodeURIComponent(slugRaw)}`;
    let subPath = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : '';
    if (!subPath || subPath === '/') subPath = '/';
    const normalized = normalizeRequestedPath(subPath);
    const html = await this.studio.getPublishedPageByProjectId(project.id, normalized);

    const origin = requestOrigin(req);
    const effectiveSlug = project.site_slug || project.id;
    const baseHref = `${origin}/sites/${encodeURIComponent(effectiveSlug)}/`;
    const currentUrl = `${origin}${pathname}`;

    if (!html) {
      const home = await this.studio.getPublishedPageByProjectId(project.id, '/');
      setPublicSiteHeaders(res, true);
      if (home) {
        res.status(404);
        return res.send(injectBaseAndCanonical(home, baseHref, currentUrl));
      }
      res.status(404);
      return res.send('<h1>Page introuvable</h1>');
    }

    setPublicSiteHeaders(res, true);
    res.status(200);
    return res.send(injectBaseAndCanonical(html, baseHref, currentUrl));
  }
}

/**
 * Catch-all host router: serves published sites on their verified custom domains
 * (and <slug>.<DEPLOY_BASE_DOMAIN> subdomains) by matching the HTTP Host header.
 * Non-site requests pass through via next() to the rest of Nest's routes.
 */
@Controller()
export class CustomDomainCatchAllController {
  constructor(
    private readonly domains: SiteDomainsService,
    private readonly studio: SiteStudioService,
  ) {}

  @Get('*')
  async handle(
    @Req() req: Request,
    @Res() res: Response,
    @Next() next: NextFunction,
  ) {
    const pathname = new URL(req.originalUrl || '/', 'http://internal.local').pathname;
    if (
      pathname.startsWith('/api') ||
      pathname.startsWith('/sites') ||
      pathname.startsWith('/site-assets') ||
      pathname === '/health' ||
      pathname === '/live' ||
      pathname === '/ready'
    ) {
      return next();
    }

    const projectId = await this.domains.resolveHostToProject(req.headers.host);
    if (!projectId) return next();

    const normalized = normalizeRequestedPath(pathname);
    const html = await this.studio.getPublishedPageByProjectId(projectId, normalized);
    const origin = requestOrigin(req);
    const baseHref = `${origin}/`;
    const currentUrl = `${origin}${pathname}`;

    setPublicSiteHeaders(res, true);
    if (html) {
      res.status(200);
      return res.send(injectBaseAndCanonical(html, baseHref, currentUrl));
    }
    const home = await this.studio.getPublishedPageByProjectId(projectId, '/');
    res.status(home ? 404 : 404);
    if (home) return res.send(injectBaseAndCanonical(home, baseHref, currentUrl));
    return res.send('<h1>Site non publié</h1>');
  }
}
