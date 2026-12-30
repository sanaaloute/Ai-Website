import {
  BF_PAYMENT_METHODS,
  formatPhoneBfDisplay,
  formatXof,
  normalizePhoneBf,
} from '@/lib/yengapay-core';
import {
  CatalogItem,
  SiteBlueprint,
  SitePage,
  SiteSection,
  extractPurchasableCatalog,
  normalizePagePath,
} from './site-blueprint';

export interface RenderSiteOptions {
  siteKey: string; // slug or project id used in public API URLs
  publicApiBase: string; // e.g. http://127.0.0.1:4000 (absolute so custom domains & srcDoc previews work)
  baseHref: string; // use '__SITE_BASE__' for persisted host-agnostic pages
  previewMode?: boolean;
  paymentConfigured?: boolean;
  whatsappOverride?: string | null;
  allowCodOverride?: boolean;
  allowWhatsappOverride?: boolean;
}

export interface RenderedSite {
  pages: Array<{ path: string; html: string }>;
}

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function luminance(hex: string): number {
  const clean = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrastText(hex: string): string {
  return luminance(hex) > 0.48 ? '#142124' : '#FFFFFF';
}

function softTint(hex: string, alphaHex: string): string {
  return `${hex}${alphaHex}`;
}

const ICON_PATHS: Record<string, string> = {
  payment: 'M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 3h18M7 15h4',
  delivery: 'M3 6h11v9H3zM14 9h4l3 3v3h-7M7 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm10 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  shield: 'M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Zm-3 9 2 2 4-4',
  chat: 'M4 5h16v11H8l-4 4V5Zm4 5h8M8 12h5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v5l3 2',
  leaf: 'M5 19c8 1 14-4 14-14C9 4 4 9 5 19Zm0 0 7-7',
  target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-5a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0-4h.01',
  heart: 'M12 20s-8-4.8-8-10a4.5 4.5 0 0 1 8-3 4.5 4.5 0 0 1 8 3c0 5.2-8 10-8 10Z',
  check: 'm5 12 4 4L19 6',
  star: 'm12 3 2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 16.9 6.6 19.8l1.1-6.1-4.5-4.3 6.1-.8L12 3Z',
  bag: 'M6 8h12l1 12H5L6 8Zm3 0V6a3 3 0 0 1 6 0v2',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  phone: 'M6 3h4l1 5-2 2c1.5 3 3.5 5 6.5 6.5l2-2 3.5 1v4c0 1-1 2-2 2C10 22.5 1.5 14 4 5c.3-1.2 1-2 2-2Z',
  whatsapp: 'M12 3a9 9 0 0 0-7.8 13.5L3 21l4.6-1.2A9 9 0 1 0 12 3Zm-3.5 5.5c.3-.5.7-.5 1-.5l.8 1.8c.1.3 0 .6-.2.8l-.5.5c.8 1.5 1.8 2.5 3.3 3.3l.5-.5c.2-.2.5-.3.8-.2l1.8.8c0 .3 0 .7-.5 1-1.5 1.2-5.7-1.3-7-4.3-.5-1.1-.5-1.9 0-2.7Z',
  map: 'M12 21s-6-5.3-6-11a6 6 0 0 1 12 0c0 5.7-6 11-6 11Zm0-8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  close: 'M6 6l12 12M18 6 6 18',
};

function icon(name: string | undefined, size = 22): string {
  const path = ICON_PATHS[name || 'check'] ?? ICON_PATHS.check;
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
}

function operatorBadgeHtml(m: (typeof BF_PAYMENT_METHODS)[number]): string {
  return `<span class="op-badge" style="background:${m.color};color:${m.textColor}">${esc(m.shortLabel)}</span>`;
}

function methodBadgesForItems(items: string[], selectedIds: string[]): string {
  const found = new Set<string>();
  for (const text of items) {
    const low = text.toLowerCase();
    for (const m of BF_PAYMENT_METHODS) {
      if (low.includes(m.shortLabel.toLowerCase()) || m.yengapayHints.some((h) => low.includes(h))) found.add(m.id);
    }
  }
  const ids = found.size > 0 ? Array.from(found) : selectedIds;
  return ids
    .slice(0, 6)
    .map((id) => {
      const m = BF_PAYMENT_METHODS.find((x) => x.id === id);
      return m ? operatorBadgeHtml(m) : '';
    })
    .filter(Boolean)
    .join('');
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || 'BF';
}

function fallbackArt(label: string, p1: string, p2: string): string {
  return `<div class="img-fb" aria-hidden="true" style="background:linear-gradient(135deg,${p1}18,${p2}30)">
    <svg viewBox="0 0 120 90" width="100%" height="100%" preserveAspectRatio="xMidYMid slice">
      <path d="M0 60 25 35l25 25 25-30 45 35v25H0z" fill="${p1}" opacity="0.12"/>
      <circle cx="92" cy="24" r="13" fill="${p2}" opacity="0.18"/>
      <path d="M10 74 30 54l20 20 20-20 20 20" fill="none" stroke="${p1}" stroke-width="2" opacity="0.25"/>
    </svg>
    <span class="fb-initials">${esc(initials(label))}</span>
  </div>`;
}

function renderImg(url: string | undefined, alt: string, p1: string, p2: string, eager = false): string {
  const valid = url && /^(https:\/\/|http:\/\/|\/site-assets\/)/i.test(url.trim()) ? url.trim() : '';
  const imgTag = valid
    ? `<img src="${esc(valid)}" alt="${esc(alt)}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" class="card-img">`
    : '';
  return `<div class="img-wrap">${fallbackArt(alt, p1, p2)}${imgTag}</div>`;
}

function buildFavicon(name: string, primary: string, textColor: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="${primary}"/><text x="32" y="41" text-anchor="middle" font-family="Arial,sans-serif" font-size="28" font-weight="700" fill="${textColor}">${esc(initials(name).slice(0, 2))}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function sectionId(section: SiteSection, index: number): string {
  const withId = section as { id?: string };
  return withId.id ? withId.id : `sec-${section.type}-${index}`;
}

function renderCtaHref(href: string | undefined, whatsappUrl: string): string {
  if (!href || href === 'whatsapp') return whatsappUrl;
  if (href.startsWith('#')) return `./${href}`;
  if (href.startsWith('/')) return `./${href.replace(/^\/+/, '')}`;
  return href;
}

function renderSection(
  section: SiteSection,
  index: number,
  bp: SiteBlueprint,
  ctx: { whatsappUrl: string; apiBase: string; siteKey: string; onPrimary: string; primary: string; accent: string },
): string {
  const sid = sectionId(section, index);
  const p = ctx.primary;
  const ac = ctx.accent;

  switch (section.type) {
    case 'hero': {
      const titleTag = `<h1>${esc(section.title)}</h1>`;
      const highlights = section.highlights.length
        ? `<ul class="hero-highlights">${section.highlights.map((h) => `<li>${icon('check', 16)}<span>${esc(h)}</span></li>`).join('')}</ul>`
        : '';
      const ctas = `<div class="hero-actions">
        ${section.primaryCta ? `<a class="btn btn-primary btn-lg" href="${esc(renderCtaHref(section.primaryCta.href, ctx.whatsappUrl))}">${esc(section.primaryCta.label)} ${icon('arrow', 18)}</a>` : ''}
        ${section.secondaryCta ? `<a class="btn btn-outline btn-lg" href="${esc(renderCtaHref(section.secondaryCta.href, ctx.whatsappUrl))}" ${section.secondaryCta.href === 'whatsapp' ? 'target="_blank" rel="noopener"' : ''}>${esc(section.secondaryCta.label)}</a>` : ''}
      </div>`;

      if (section.variant === 'banner') {
        return `<section class="hero hero-banner">
          <div class="container hero-banner-inner">
            ${section.badge ? `<span class="eyebrow-pill">${esc(section.badge)}</span>` : ''}
            ${titleTag}
            <p class="hero-sub">${esc(section.subtitle)}</p>
            ${ctas}
          </div>
        </section>`;
      }
      if (section.variant === 'centered') {
        return `<section class="hero hero-centered">
          <div class="container hero-center-inner">
            ${section.badge ? `<span class="eyebrow-pill">${esc(section.badge)}</span>` : ''}
            ${titleTag}
            <p class="hero-sub">${esc(section.subtitle)}</p>
            ${ctas}
            ${highlights}
          </div>
          <div class="container hero-center-media">${renderImg(section.imageUrl, section.title, p, ac, true)}</div>
        </section>`;
      }
      return `<section class="hero hero-split">
        <div class="container hero-grid">
          <div class="hero-copy">
            ${section.badge ? `<span class="eyebrow-pill">${esc(section.badge)}</span>` : ''}
            ${titleTag}
            <p class="hero-sub">${esc(section.subtitle)}</p>
            ${ctas}
            ${highlights}
          </div>
          <div class="hero-visual">
            <div class="hero-photo-card">
              ${renderImg(section.imageUrl, section.title, p, ac, true)}
              <div class="hero-float-card">
                <span class="float-dot"></span>
                <div><strong>Paiement Mobile Money</strong><small>${methodBadgesForItems([], bp.payment.methods)}</small></div>
              </div>
            </div>
          </div>
        </div>
      </section>`;
    }

    case 'trust': {
      const badges = methodBadgesForItems(section.items, bp.payment.methods);
      return `<section class="trust-strip" aria-label="Moyens de paiement et engagements">
        <div class="container trust-inner">
          <div class="trust-pills">${badges}</div>
          <ul class="trust-items">${section.items.map((it) => `<li>${icon('check', 15)}<span>${esc(it)}</span></li>`).join('')}</ul>
        </div>
      </section>`;
    }

    case 'products': {
      const categories = Array.from(new Set(section.items.map((it) => it.category).filter((c): c is string => Boolean(c))));
      const filters = categories.length > 1
        ? `<div class="cat-bar" role="group" aria-label="Catégories">
            <button type="button" class="cat-chip is-active" data-cat-filter="__all">Tous <span>${section.items.length}</span></button>
            ${categories.map((c) => `<button type="button" class="cat-chip" data-cat-filter="${esc(c)}">${esc(c)}</button>`).join('')}
          </div>`
        : '';
      const cards = section.items.map((it) => {
        const hasPrice = it.priceXof > 0;
        return `<article class="product-card" data-product-card data-category="${esc(it.category ?? '')}" data-search-text="${esc((it.name + ' ' + (it.description ?? '') + ' ' + (it.category ?? '')).toLowerCase())}">
          <div class="product-media">
            ${renderImg(it.imageUrl, it.name, p, ac)}
            ${it.badge ? `<span class="product-badge">${esc(it.badge)}</span>` : ''}
          </div>
          <div class="product-body">
            ${it.category ? `<div class="product-cat">${esc(it.category)}</div>` : ''}
            <h3>${esc(it.name)}</h3>
            ${it.description ? `<p class="product-desc">${esc(it.description)}</p>` : ''}
            <div class="product-price-row">
              <div class="price-group">
                ${it.oldPriceXof && it.oldPriceXof > it.priceXof ? `<span class="old-price">${esc(formatXof(it.oldPriceXof))}</span>` : ''}
                ${hasPrice ? `<strong class="price">${esc(formatXof(it.priceXof))}</strong>${it.unit ? `<small class="unit"> / ${esc(it.unit)}</small>` : ''}` : '<strong class="price">Sur devis</strong>'}
              </div>
            </div>
            <div class="product-actions">
              ${hasPrice && section.enableCart
                ? `<button type="button" class="btn btn-primary btn-sm grow" data-add-item="${esc(it.id)}">${icon('bag', 16)} Ajouter au panier</button>
                   <button type="button" class="btn btn-soft btn-sm" data-buy-now="${esc(it.id)}" title="Commander immédiatement">Commander</button>`
                : `<a class="btn btn-primary btn-sm grow" href="${esc(ctx.whatsappUrl)}" target="_blank" rel="noopener">${icon('whatsapp', 16)} Demander le prix</a>`}
            </div>
          </div>
        </article>`;
      }).join('');

      return `<section class="section" id="${esc(sid)}" data-catalog-block>
        <div class="container">
          <div class="section-head split-head">
            <div><span class="section-kicker">Catalogue</span><h2>${esc(section.title)}</h2>${section.subtitle ? `<p class="section-sub">${esc(section.subtitle)}</p>` : ''}</div>
            <div class="search-wrap">
              <input type="search" data-catalog-search placeholder="Rechercher un article…" aria-label="Rechercher un article">
            </div>
          </div>
          ${filters}
          <div class="product-grid" data-product-grid>${cards}</div>
          <p class="empty-filter" data-empty-filter hidden>Aucun article ne correspond à votre recherche. <a href="${esc(ctx.whatsappUrl)}" target="_blank" rel="noopener">Demandez-nous sur WhatsApp</a>.</p>
        </div>
      </section>`;
    }

    case 'services': {
      const cards = section.items.map((it) => {
        const price = it.priceXof ?? 0;
        return `<article class="service-card">
          ${it.imageUrl ? `<div class="service-media">${renderImg(it.imageUrl, it.name, p, ac)}</div>` : `<div class="service-icon-top">${icon('check', 24)}</div>`}
          <div class="service-body">
            <div class="service-meta">${it.duration ? `<span>${esc(it.duration)}</span>` : ''}${it.unit ? `<span class="meta-dot">· ${esc(it.unit)}</span>` : ''}</div>
            <h3>${esc(it.name)}</h3>
            <p>${esc(it.description)}</p>
            <div class="service-foot">
              <div class="service-price">${price > 0 ? `<strong>${esc(formatXof(price))}</strong>${it.unit ? `<small> / ${esc(it.unit)}</small>` : ''}` : '<span class="quote-tag">Sur devis</span>'}</div>
              ${price > 0
                ? `<div class="service-btns"><button type="button" class="btn btn-soft btn-sm" data-add-item="${esc(it.id)}">Panier</button><button type="button" class="btn btn-primary btn-sm" data-buy-now="${esc(it.id)}">Commander</button></div>`
                : `<a class="btn btn-outline btn-sm" href="${esc(ctx.whatsappUrl)}" target="_blank" rel="noopener">Demander un devis</a>`}
            </div>
          </div>
        </article>`;
      }).join('');
      return `<section class="section section-alt" id="${esc(sid)}">
        <div class="container">
          <div class="section-head"><span class="section-kicker">Prestations</span><h2>${esc(section.title)}</h2>${section.subtitle ? `<p class="section-sub">${esc(section.subtitle)}</p>` : ''}</div>
          <div class="service-grid">${cards}</div>
        </div>
      </section>`;
    }

    case 'pricing': {
      const cards = section.plans.map((pl) => `<article class="price-card ${pl.highlighted ? 'is-highlighted' : ''}">
        ${pl.highlighted ? '<span class="popular-pill">Le plus choisi</span>' : ''}
        <h3>${esc(pl.name)}</h3>
        ${pl.description ? `<p class="price-desc">${esc(pl.description)}</p>` : ''}
        <div class="plan-price">${pl.priceXof > 0 ? `<strong>${esc(formatXof(pl.priceXof))}</strong>` : '<strong>Gratuit</strong>'}${pl.period ? `<span>${esc(pl.period)}</span>` : ''}</div>
        <ul class="plan-features">${pl.features.map((f) => `<li>${icon('check', 16)}<span>${esc(f)}</span></li>`).join('')}</ul>
        ${pl.priceXof > 0
          ? `<button type="button" class="btn ${pl.highlighted ? 'btn-primary' : 'btn-outline'} btn-block" data-buy-now="${esc(pl.id)}">${esc(pl.ctaLabel ?? 'Choisir ce forfait')}</button>`
          : `<a class="btn btn-outline btn-block" href="${esc(ctx.whatsappUrl)}" target="_blank" rel="noopener">${esc(pl.ctaLabel ?? 'Nous contacter')}</a>`}
      </article>`).join('');
      return `<section class="section" id="${esc(sid)}">
        <div class="container">
          <div class="section-head center-head"><span class="section-kicker">Tarifs</span><h2>${esc(section.title)}</h2>${section.subtitle ? `<p class="section-sub">${esc(section.subtitle)}</p>` : ''}</div>
          <div class="pricing-grid">${cards}</div>
          <p class="payment-footnote">Paiement sécurisé via YengaPay : ${methodBadgesForItems([], bp.payment.methods)} — ou en espèces à la livraison selon disponibilité.</p>
        </div>
      </section>`;
    }

    case 'features': {
      const cards = section.items.map((it) => `<article class="feature-card">
        <div class="feature-icon">${icon(it.icon, 24)}</div>
        <h3>${esc(it.title)}</h3>
        <p>${esc(it.description)}</p>
      </article>`).join('');
      return `<section class="section section-alt" id="${esc(sid)}">
        <div class="container">
          <div class="section-head"><span class="section-kicker">Nos atouts</span><h2>${esc(section.title)}</h2>${section.subtitle ? `<p class="section-sub">${esc(section.subtitle)}</p>` : ''}</div>
          <div class="feature-grid">${cards}</div>
        </div>
      </section>`;
    }

    case 'stats':
      return `<section class="stats-band" id="${esc(sid)}">
        <div class="container stats-grid">${section.items.map((it) => `<div class="stat-item"><strong>${esc(it.value)}</strong><span>${esc(it.label)}</span></div>`).join('')}</div>
      </section>`;

    case 'testimonials': {
      const cards = section.items.map((it) => `<figure class="testimonial-card">
        <div class="stars" aria-label="${it.rating} étoiles">${Array.from({ length: it.rating }).map(() => `<span aria-hidden="true">★</span>`).join('')}</div>
        <blockquote>« ${esc(it.quote)} »</blockquote>
        <figcaption><span class="avatar">${esc(initials(it.name))}</span><span><strong>${esc(it.name)}</strong>${it.city ? `<small>${esc(it.city)}</small>` : ''}</span></figcaption>
      </figure>`).join('');
      return `<section class="section" id="${esc(sid)}">
        <div class="container">
          <div class="section-head"><span class="section-kicker">Avis clients</span><h2>${esc(section.title)}</h2>${section.subtitle ? `<p class="section-sub">${esc(section.subtitle)}</p>` : ''}</div>
          <div class="testimonial-grid">${cards}</div>
        </div>
      </section>`;
    }

    case 'gallery':
      return `<section class="section section-alt" id="${esc(sid)}">
        <div class="container">
          <div class="section-head"><span class="section-kicker">Galerie</span><h2>${esc(section.title)}</h2>${section.subtitle ? `<p class="section-sub">${esc(section.subtitle)}</p>` : ''}</div>
          <div class="gallery-grid">${section.images.map((im) => `<figure class="gallery-item" data-lightbox="${esc(im.url)}" data-caption="${esc(im.caption ?? '')}" tabindex="0" role="button" aria-label="Agrandir l'image ${esc(im.caption ?? '')}">${renderImg(im.url, im.caption ?? section.title, p, ac)}${im.caption ? `<figcaption>${esc(im.caption)}</figcaption>` : ''}</figure>`).join('')}</div>
        </div>
      </section>`;

    case 'faq':
      return `<section class="section section-alt" id="${esc(sid)}">
        <div class="container narrow">
          <div class="section-head center-head"><span class="section-kicker">FAQ</span><h2>${esc(section.title)}</h2></div>
          <div class="faq-list">${section.items.map((it, i) => `<details class="faq-item" ${i === 0 ? 'open' : ''}><summary><span>${esc(it.question)}</span><span class="faq-plus" aria-hidden="true">+</span></summary><p>${esc(it.answer)}</p></details>`).join('')}</div>
        </div>
      </section>`;

    case 'booking': {
      return `<section class="section" id="${esc(sid)}" data-booking-section>
        <div class="container booking-grid">
          <div class="booking-info">
            <span class="section-kicker">Réservation rapide</span>
            <h2>${esc(section.title)}</h2>
            ${section.subtitle ? `<p class="section-sub">${esc(section.subtitle)}</p>` : ''}
            <ol class="steps-list">
              <li><strong>1. Choisissez le service et l’horaire</strong><span>Sélectionnez le créneau qui vous arrange.</span></li>
              <li><strong>2. Recevez la confirmation</strong><span>Notre équipe vous rappelle ou vous écrit sur WhatsApp.</span></li>
              <li><strong>3. Payez simplement</strong><span>Sur place en Mobile Money ou via notre page de paiement sécurisé.</span></li>
            </ol>
            <a class="btn btn-wa btn-lg" href="${esc(ctx.whatsappUrl)}" target="_blank" rel="noopener">${icon('whatsapp', 20)} Réserver par WhatsApp</a>
          </div>
          <form class="form-card" data-site-form="booking" novalidate>
            <label class="field"><span>Nom complet *</span><input type="text" name="name" required minlength="2" autocomplete="name" placeholder="Ex. Aminata Ouédraogo"></label>
            <label class="field"><span>Numéro de téléphone (WhatsApp) *</span><input type="tel" name="phone" required autocomplete="tel" inputmode="tel" placeholder="Ex. 70 12 34 56"></label>
            <div class="form-row-2">
              <label class="field"><span>Service souhaité *</span><select name="service" required>${section.services.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}</select></label>
              <label class="field"><span>Créneau préféré</span><select name="preferredTime">${section.slots.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}</select></label>
            </div>
            <label class="field"><span>Date souhaitée *</span><input type="date" name="preferredDate" required data-date-min></label>
            <label class="field"><span>Précision (facultatif)</span><textarea name="message" rows="2" placeholder="Votre quartier, remarque particulière…"></textarea></label>
            <label class="hp-field" aria-hidden="true">Website<input type="text" name="website" tabindex="-1" autocomplete="off"></label>
            <button type="submit" class="btn btn-primary btn-block btn-lg">${esc(section.buttonLabel)}</button>
            <div class="form-feedback" role="status" aria-live="polite"></div>
          </form>
        </div>
      </section>`;
    }

    case 'contact': {
      const phoneDisp = formatPhoneBfDisplay(bp.contact.phone);
      const telHref = `tel:${(normalizePhoneBf(bp.contact.phone) ?? bp.contact.phone).replace(/\s+/g, '')}`;
      const mapsUrl = `https://www.openstreetmap.org/search?query=${encodeURIComponent(`${bp.contact.address} Burkina Faso`)}`;
      return `<section class="section section-alt" id="${esc(sid)}">
        <div class="container contact-grid">
          <div>
            <span class="section-kicker">Contact & localisation</span>
            <h2>${esc(section.title)}</h2>
            ${section.subtitle ? `<p class="section-sub">${esc(section.subtitle)}</p>` : ''}
            <div class="contact-cards">
              <a class="contact-line" href="${esc(telHref)}"><span class="cl-icon">${icon('phone', 20)}</span><span><small>Téléphone</small><strong>${esc(phoneDisp)}</strong></span></a>
              <a class="contact-line" href="${esc(ctx.whatsappUrl)}" target="_blank" rel="noopener"><span class="cl-icon wa">${icon('whatsapp', 20)}</span><span><small>WhatsApp direct</small><strong>Écrire un message</strong></span></a>
              <a class="contact-line" href="${esc(mapsUrl)}" target="_blank" rel="noopener"><span class="cl-icon">${icon('map', 20)}</span><span><small>Adresse</small><strong>${esc(bp.contact.address)}${bp.contact.quartier ? ` (${esc(bp.contact.quartier)})` : ''}</strong><em>Ouvrir dans OpenStreetMap →</em></span></a>
              ${bp.contact.email ? `<a class="contact-line" href="mailto:${esc(bp.contact.email)}"><span class="cl-icon">@</span><span><small>Email</small><strong>${esc(bp.contact.email)}</strong></span></a>` : ''}
              ${bp.contact.hours ? `<div class="contact-line static"><span class="cl-icon">${icon('clock', 20)}</span><span><small>Horaires</small><strong>${esc(bp.contact.hours)}</strong></span></div>` : ''}
            </div>
          </div>
          ${section.showForm
            ? `<form class="form-card" data-site-form="contact" novalidate>
                <h3>Envoyez-nous un message</h3>
                <label class="field"><span>Nom complet *</span><input type="text" name="name" required minlength="2" autocomplete="name" placeholder="Votre nom"></label>
                <label class="field"><span>Téléphone *</span><input type="tel" name="phone" required inputmode="tel" autocomplete="tel" placeholder="Ex. 70 12 34 56"></label>
                <label class="field"><span>Votre message *</span><textarea name="message" rows="4" required placeholder="Dites-nous ce dont vous avez besoin…"></textarea></label>
                <label class="hp-field" aria-hidden="true">Website<input type="text" name="website" tabindex="-1" autocomplete="off"></label>
                <button type="submit" class="btn btn-primary btn-block btn-lg">Envoyer le message</button>
                <div class="form-feedback" role="status" aria-live="polite"></div>
              </form>`
            : ''}
        </div>
      </section>`;
    }

    case 'cta':
      return `<section class="cta-band" id="${esc(sid)}">
        <div class="container cta-inner">
          <div><h2>${esc(section.title)}</h2>${section.subtitle ? `<p>${esc(section.subtitle)}</p>` : ''}</div>
          <a class="btn btn-light btn-lg" href="${esc(renderCtaHref(section.ctaHref, ctx.whatsappUrl))}" ${section.ctaHref === 'whatsapp' || !section.ctaHref ? 'target="_blank" rel="noopener"' : ''}>${icon('whatsapp', 20)} ${esc(section.ctaLabel)}</a>
        </div>
      </section>`;

    default:
      return '';
  }
}

function buildCss(bp: SiteBlueprint, onPrimary: string): string {
  const c = bp.brand.palette;
  const radius = bp.style.radius === 'sharp' ? '4px' : bp.style.radius === 'round' ? '20px' : '12px';
  const cardRadius = bp.style.radius === 'sharp' ? '6px' : bp.style.radius === 'round' ? '26px' : '18px';
  const fontHeading = bp.brand.fontStyle === 'serif'
    ? 'Georgia, "Times New Roman", "Noto Serif", serif'
    : 'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  const tracking = bp.brand.fontStyle === 'serif' ? '-0.01em' : '-0.03em';
  const patternSvg = `<svg xmlns='http://www.w3.org/2000/svg' width='48' height='48' viewBox='0 0 48 48'><path d='M24 4 44 24 24 44 4 24Z' fill='none' stroke='${encodeURIComponent(c.accent)}' stroke-opacity='0.16' stroke-width='2'/><circle cx='24' cy='24' r='5' fill='${encodeURIComponent(c.primary)}' fill-opacity='0.08'/></svg>`;

  return `
:root{
  --primary:${c.primary};--primary-dark:${c.secondary};--accent:${c.accent};
  --bg:${c.bg};--surface:${c.surface};--text:${c.text};--muted:${c.muted};
  --on-primary:${onPrimary};--radius:${radius};--card-radius:${cardRadius};
  --border:color-mix(in srgb,var(--text) 11%,transparent);
  --soft:color-mix(in srgb,var(--primary) 8%,var(--surface));
  --shadow-sm:0 1px 2px rgba(16,24,40,.05),0 2px 8px rgba(16,24,40,.04);
  --shadow-md:0 12px 32px -10px rgba(16,24,40,.14),0 2px 8px rgba(16,24,40,.05);
  --shadow-lg:0 28px 60px -20px rgba(16,24,40,.26);
}
*,*::before,*::after{box-sizing:border-box}
html{scroll-behavior:smooth;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;line-height:1.6;font-size:16px;-webkit-font-smoothing:antialiased;overflow-x:hidden}
h1,h2,h3,h4{margin:0 0 .5em;font-family:${fontHeading};letter-spacing:${tracking};line-height:1.15;font-weight:700}
p{margin:0 0 1em}
a{color:inherit;text-decoration:none}
img{max-width:100%;display:block}
button,input,select,textarea{font:inherit;color:inherit}
[hidden]{display:none!important}
.container{width:100%;max-width:1180px;margin:0 auto;padding:0 24px}
.container.narrow{max-width:840px}
.topbar{background:var(--primary-dark);color:${contrastText(c.secondary)};font-size:12.5px;padding:7px 0;letter-spacing:.01em}
.topbar-inner{display:flex;justify-content:space-between;align-items:center;gap:16px}
.topbar-left,.topbar-right{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.topbar a{font-weight:600;text-decoration:underline;text-underline-offset:3px}
.site-header{position:sticky;top:0;z-index:40;background:color-mix(in srgb,var(--bg) 88%,transparent);backdrop-filter:saturate(180%) blur(14px);-webkit-backdrop-filter:saturate(180%) blur(14px);border-bottom:1px solid var(--border);transition:box-shadow .2s}
.site-header.is-scrolled{box-shadow:var(--shadow-sm)}
.header-inner{display:flex;align-items:center;justify-content:space-between;gap:24px;min-height:74px}
.brand-link{display:flex;align-items:center;gap:11px;min-width:0}
.brand-logo{width:42px;height:42px;flex:none;border-radius:12px;overflow:hidden;box-shadow:var(--shadow-sm)}
.brand-logo svg{display:block;width:100%;height:100%}
.brand-name{font-family:${fontHeading};font-weight:800;font-size:19px;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:260px}
.brand-tagline{font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:260px;display:block}
.main-nav{display:flex;align-items:center;gap:6px}
.main-nav a{padding:8px 14px;border-radius:999px;font-size:14.5px;font-weight:600;color:var(--muted);transition:all .15s}
.main-nav a:hover{color:var(--text);background:var(--soft)}
.main-nav a.is-active{color:var(--primary);background:var(--soft)}
.header-actions{display:flex;align-items:center;gap:10px}
.header-cart{display:inline-flex;align-items:center;gap:7px;padding:8px 14px;border-radius:999px;border:1px solid var(--border);background:var(--surface);font-weight:600;font-size:13.5px;cursor:pointer}
.cart-badge{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:var(--primary);color:var(--on-primary);font-size:11px;font-weight:800}
.nav-toggle{display:none;background:none;border:1px solid var(--border);border-radius:10px;padding:8px;cursor:pointer}
.mobile-nav{display:none;border-top:1px solid var(--border);padding:12px 24px 18px;background:var(--bg)}
.mobile-nav.is-open{display:block}
.mobile-nav a{display:block;padding:11px 8px;font-weight:600;border-bottom:1px solid var(--border)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border-radius:var(--radius);font-weight:700;font-size:14.5px;line-height:1.2;padding:12px 20px;border:1.5px solid transparent;cursor:pointer;transition:transform .16s,box-shadow .16s,background .16s,border-color .16s;text-align:center;white-space:nowrap}
.btn:hover{transform:translateY(-1px)}
.btn:active{transform:translateY(0)}
.btn:disabled{opacity:.6;cursor:not-allowed;transform:none}
.btn-primary{background:var(--primary);color:var(--on-primary);box-shadow:0 8px 20px -8px color-mix(in srgb,var(--primary) 55%,transparent)}
.btn-primary:hover{background:var(--primary-dark)}
.btn-outline{border-color:var(--border);background:var(--surface);color:var(--text)}
.btn-outline:hover{border-color:var(--primary);color:var(--primary)}
.btn-soft{background:var(--soft);color:var(--primary)}
.btn-light{background:var(--surface);color:var(--primary);box-shadow:var(--shadow-md)}
.btn-wa{background:#25D366;color:#0B2E18}
.btn-lg{padding:15px 24px;font-size:15.5px}
.btn-sm{padding:9px 13px;font-size:13px;border-radius:calc(var(--radius) - 2px)}
.btn-block{width:100%}
.grow{flex:1}
.eyebrow-pill{display:inline-flex;align-items:center;gap:8px;padding:6px 13px;border-radius:999px;background:var(--soft);color:var(--primary);font-size:12.5px;font-weight:700;margin-bottom:18px;border:1px solid color-mix(in srgb,var(--primary) 15%,transparent)}
.eyebrow-pill::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--primary)}
.hero{position:relative;background-image:url("data:image/svg+xml,${encodeURIComponent(patternSvg)}"),radial-gradient(ellipse 80% 60% at 85% 10%,color-mix(in srgb,var(--accent) 14%,transparent),transparent 70%),radial-gradient(ellipse 70% 70% at 10% 20%,color-mix(in srgb,var(--primary) 10%,transparent),transparent 70%);background-size:48px 48px,100% 100%,100% 100%}
.hero-split{padding:72px 0 76px}
.hero-grid{display:grid;grid-template-columns:1.06fr .94fr;gap:56px;align-items:center}
.hero h1{font-size:clamp(34px,4.6vw,60px);margin-bottom:20px;color:var(--text)}
.hero-sub{font-size:clamp(16px,1.5vw,19px);color:var(--muted);line-height:1.7;max-width:580px;margin-bottom:28px}
.hero-actions{display:flex;flex-wrap:wrap;gap:12px;margin-bottom:28px}
.hero-highlights{list-style:none;padding:0;margin:0;display:flex;flex-wrap:wrap;gap:10px 20px}
.hero-highlights li{display:flex;align-items:center;gap:6px;font-size:13.5px;font-weight:600;color:var(--text)}
.hero-highlights li svg{color:var(--primary);flex:none}
.hero-photo-card{position:relative;border-radius:calc(var(--card-radius) + 8px);overflow:visible;box-shadow:var(--shadow-lg)}
.hero-photo-card>.img-wrap{border-radius:var(--card-radius);aspect-ratio:4/4.3;box-shadow:inset 0 0 0 1px var(--border)}
.hero-float-card{position:absolute;left:-22px;bottom:24px;z-index:3;background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:13px 16px;box-shadow:var(--shadow-md);display:flex;align-items:flex-start;gap:11px;max-width:88%}
.hero-float-card strong{display:block;font-size:13.5px}
.hero-float-card small{display:flex;gap:4px;flex-wrap:wrap;margin-top:6px}
.float-dot{width:9px;height:9px;border-radius:50%;background:#22C55E;margin-top:5px;box-shadow:0 0 0 4px rgba(34,197,94,.16);flex:none}
.hero-centered{padding:68px 0 0;text-align:center}
.hero-center-inner{max-width:860px}
.hero-center-inner .hero-sub{margin-left:auto;margin-right:auto}
.hero-center-inner .hero-actions,.hero-center-inner .hero-highlights{justify-content:center}
.hero-center-media{margin-top:36px}
.hero-center-media>.img-wrap{border-radius:var(--card-radius);aspect-ratio:16/7.5;box-shadow:var(--shadow-lg)}
.hero-banner{padding:56px 0;background-color:var(--primary-dark);color:${contrastText(c.secondary)};background-blend-mode:normal}
.hero-banner h1{color:inherit;font-size:clamp(32px,4vw,48px)}
.hero-banner .hero-sub{color:color-mix(in srgb,currentColor 80%,transparent);margin-bottom:20px}
.hero-banner .eyebrow-pill{background:rgba(255,255,255,.14);color:inherit;border-color:rgba(255,255,255,.22)}
.img-wrap{position:relative;width:100%;aspect-ratio:4/3;overflow:hidden;background:var(--soft);border-radius:var(--card-radius)}
.hero-photo-card .img-wrap{aspect-ratio:inherit;height:520px}
.card-img{position:relative;z-index:1;width:100%;height:100%;object-fit:cover;transition:transform .45s cubic-bezier(.2,.8,.2,1)}
.img-fb{position:absolute;inset:0;z-index:0;display:flex;align-items:center;justify-content:center;overflow:hidden}
.fb-initials{position:absolute;font-family:${fontHeading};font-weight:800;font-size:48px;color:var(--primary);opacity:.55;letter-spacing:-.04em}
.op-badge{display:inline-flex;align-items:center;justify-content:center;padding:3px 8px;border-radius:6px;font-size:10.5px;font-weight:800;letter-spacing:.01em;line-height:1.2;white-space:nowrap}
.trust-strip{background:var(--surface);border-top:1px solid var(--border);border-bottom:1px solid var(--border);padding:16px 0}
.trust-inner{display:flex;align-items:center;justify-content:space-between;gap:20px;flex-wrap:wrap}
.trust-pills{display:flex;gap:6px;flex-wrap:wrap}
.trust-items{list-style:none;padding:0;margin:0;display:flex;flex-wrap:wrap;gap:10px 22px}
.trust-items li{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;color:var(--muted)}
.trust-items li svg{color:var(--primary)}
.section{padding:84px 0}
.section-alt{background:var(--surface)}
.section-head{margin-bottom:36px;max-width:720px}
.section-kicker{display:inline-block;font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.14em;color:var(--primary);margin-bottom:10px}
.section-head h2,.contact-grid h2,.booking-info h2{font-size:clamp(26px,3vw,40px);margin-bottom:12px}
.section-sub{color:var(--muted);font-size:16.5px;line-height:1.65;margin:0}
.split-head{max-width:none;display:flex;align-items:flex-end;justify-content:space-between;gap:24px;flex-wrap:wrap}
.center-head{text-align:center;margin-left:auto;margin-right:auto}
.search-wrap input{width:290px;max-width:100%;padding:11px 16px;border-radius:999px;border:1.5px solid var(--border);background:var(--bg);outline:none;font-size:14px}
.search-wrap input:focus{border-color:var(--primary);box-shadow:0 0 0 4px color-mix(in srgb,var(--primary) 12%,transparent)}
.cat-bar{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:24px}
.cat-chip{padding:7px 14px;border-radius:999px;border:1px solid var(--border);background:var(--surface);font-size:13px;font-weight:600;cursor:pointer;color:var(--muted)}
.cat-chip span{opacity:.7;font-size:11px;margin-left:4px}
.cat-chip.is-active{background:var(--primary);color:var(--on-primary);border-color:var(--primary)}
.product-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(255px,1fr));gap:24px}
.product-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--card-radius);overflow:hidden;box-shadow:var(--shadow-sm);display:flex;flex-direction:column;transition:transform .22s,box-shadow .22s,border-color .22s}
.product-card:hover{transform:translateY(-4px);box-shadow:var(--shadow-md);border-color:color-mix(in srgb,var(--primary) 28%,var(--border))}
.product-card:hover .card-img{transform:scale(1.045)}
.section .product-card{background:var(--surface)}
.section-alt .product-card{background:var(--bg)}
.product-media{position:relative}
.product-media .img-wrap{border-radius:0;aspect-ratio:4/3}
.product-badge{position:absolute;z-index:2;top:12px;left:12px;padding:5px 10px;border-radius:999px;background:var(--surface);color:var(--primary);font-size:11.5px;font-weight:800;box-shadow:var(--shadow-sm)}
.product-body{padding:18px;display:flex;flex-direction:column;flex:1}
.product-cat{font-size:11px;text-transform:uppercase;letter-spacing:.1em;color:var(--primary);font-weight:700;margin-bottom:5px}
.product-body h3{font-size:17.5px;line-height:1.3;margin-bottom:8px;font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;letter-spacing:-.015em}
.product-desc{font-size:13.5px;color:var(--muted);line-height:1.5;margin-bottom:14px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.product-price-row{margin-top:auto;margin-bottom:14px}
.old-price{display:block;font-size:12.5px;color:var(--muted);text-decoration:line-through}
.price{font-size:20px;font-weight:800;color:var(--text);letter-spacing:-.02em}
.unit{font-size:12px;color:var(--muted)}
.product-actions{display:flex;gap:7px;flex-wrap:wrap}
.empty-filter{text-align:center;padding:32px;color:var(--muted);font-weight:500}
.empty-filter a{color:var(--primary);text-decoration:underline}
.service-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:22px}
.service-card{border:1px solid var(--border);border-radius:var(--card-radius);overflow:hidden;background:var(--bg);display:flex;flex-direction:column}
.service-icon-top{padding:20px 22px 0;color:var(--primary)}
.service-media .img-wrap{border-radius:0;aspect-ratio:16/9}
.service-body{padding:22px;display:flex;flex-direction:column;flex:1}
.service-meta{font-size:12px;color:var(--muted);min-height:18px;margin-bottom:6px;font-weight:600}
.meta-dot{margin-left:4px}
.service-body h3{font-size:19px}
.service-body p{font-size:14.5px;color:var(--muted);flex:1}
.service-foot{border-top:1px solid var(--border);padding-top:16px;margin-top:8px;display:flex;flex-direction:column;gap:12px}
.service-price strong{font-size:20px}
.service-price small{color:var(--muted)}
.quote-tag{font-weight:700;color:var(--primary)}
.service-btns{display:flex;gap:8px}
.pricing-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:24px;align-items:stretch}
.price-card{position:relative;border:1px solid var(--border);border-radius:var(--card-radius);padding:30px 26px;background:var(--surface);display:flex;flex-direction:column;box-shadow:var(--shadow-sm)}
.price-card.is-highlighted{border:2px solid var(--primary);box-shadow:var(--shadow-md);transform:translateY(-4px)}
.popular-pill{position:absolute;top:-13px;left:24px;background:var(--primary);color:var(--on-primary);font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;padding:5px 12px;border-radius:999px}
.price-card h3{font-size:20px}
.price-desc{font-size:14px;color:var(--muted);min-height:42px}
.plan-price{margin:14px 0 20px;display:flex;align-items:baseline;gap:6px;flex-wrap:wrap}
.plan-price strong{font-size:31px;letter-spacing:-.03em;color:var(--primary)}
.plan-price span{color:var(--muted);font-size:14px;font-weight:600}
.plan-features{list-style:none;padding:0;margin:0 0 26px;flex:1;display:grid;gap:10px}
.plan-features li{display:flex;align-items:flex-start;gap:9px;font-size:14px}
.plan-features li svg{color:var(--primary);flex:none;margin-top:3px}
.payment-footnote{margin-top:26px;text-align:center;font-size:13.5px;color:var(--muted);display:flex;justify-content:center;align-items:center;gap:6px;flex-wrap:wrap}
.feature-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:22px}
.feature-card{padding:26px;border-radius:var(--card-radius);background:var(--bg);border:1px solid var(--border)}
.section-alt .feature-card{background:var(--surface)}
.feature-icon{width:48px;height:48px;border-radius:14px;background:var(--soft);color:var(--primary);display:flex;align-items:center;justify-content:center;margin-bottom:18px}
.feature-card h3{font-size:17.5px;font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;letter-spacing:-.01em}
.feature-card p{font-size:14.5px;color:var(--muted);margin:0}
.stats-band{background:var(--primary-dark);color:${contrastText(c.secondary)};padding:52px 0}
.stats-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:24px;text-align:center}
.stat-item strong{display:block;font-family:${fontHeading};font-size:clamp(28px,3.6vw,42px);line-height:1.1;margin-bottom:8px}
.stat-item span{font-size:14px;opacity:.85;font-weight:600}
.testimonial-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:22px}
.testimonial-card{margin:0;padding:26px;border-radius:var(--card-radius);border:1px solid var(--border);background:var(--surface)}
.section-alt .testimonial-card{background:var(--bg)}
.stars{color:#F59E0B;font-size:16px;letter-spacing:2px;margin-bottom:14px}
.testimonial-card blockquote{margin:0 0 20px;font-family:${fontHeading};font-size:16.5px;line-height:1.55}
.testimonial-card figcaption{display:flex;align-items:center;gap:11px}
.avatar{width:40px;height:40px;border-radius:50%;background:var(--soft);color:var(--primary);display:inline-flex;align-items:center;justify-content:center;font-weight:800;font-size:13px;flex:none}
.testimonial-card figcaption strong{display:block;font-size:14px}
.testimonial-card figcaption small{display:block;color:var(--muted);font-size:12px}
.gallery-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:18px}
.gallery-item{margin:0;cursor:zoom-in;border-radius:var(--card-radius);overflow:hidden;position:relative}
.gallery-item .img-wrap{border-radius:var(--card-radius);aspect-ratio:4/3}
.gallery-item figcaption{margin-top:8px;font-size:13px;color:var(--muted)}
.faq-list{display:grid;gap:12px}
.faq-item{border:1px solid var(--border);border-radius:var(--radius);background:var(--bg);padding:0 20px}
.section-alt .faq-item{background:var(--surface)}
.faq-item summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:18px 0;font-weight:700;font-size:15.5px}
.faq-item summary::-webkit-details-marker{display:none}
.faq-plus{font-size:22px;font-weight:400;color:var(--primary);transition:transform .2s;line-height:1}
.faq-item[open] .faq-plus{transform:rotate(45deg)}
.faq-item p{margin:0 0 18px;color:var(--muted);font-size:14.8px;line-height:1.65}
.booking-grid,.contact-grid{display:grid;grid-template-columns:1fr 1fr;gap:56px;align-items:start}
.steps-list{list-style:none;padding:0;margin:28px 0;display:grid;gap:18px}
.steps-list li{border-left:3px solid var(--primary);padding-left:16px}
.steps-list strong{display:block;font-size:15.5px}
.steps-list span{font-size:13.5px;color:var(--muted)}
.form-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--card-radius);padding:28px;box-shadow:var(--shadow-sm)}
.form-card h3{font-size:20px;margin-bottom:18px}
.field{display:block;margin-bottom:14px}
.field>span{display:block;font-size:13px;font-weight:700;margin-bottom:6px}
.field input,.field select,.field textarea{width:100%;padding:11px 14px;border:1.5px solid var(--border);border-radius:var(--radius);background:var(--bg);outline:none;font-size:14.5px;transition:border-color .15s,box-shadow .15s}
.field input:focus,.field select:focus,.field textarea:focus{border-color:var(--primary);box-shadow:0 0 0 4px color-mix(in srgb,var(--primary) 11%,transparent)}
.form-row-2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.hp-field{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none}
.form-feedback{margin-top:14px;font-size:14px;border-radius:var(--radius)}
.form-feedback:empty{display:none}
.feedback-ok{background:#ECFDF5;border:1px solid #A7F3D0;color:#065F46;padding:14px 16px}
.feedback-err{background:#FEF2F2;border:1px solid #FECACA;color:#991B1B;padding:12px 14px}
.form-feedback a{font-weight:700;text-decoration:underline}
.contact-cards{display:grid;gap:12px;margin-top:26px}
.contact-line{display:flex;align-items:flex-start;gap:14px;padding:16px;border-radius:var(--radius);border:1px solid var(--border);background:var(--surface);transition:border-color .15s}
a.contact-line:hover{border-color:var(--primary)}
.cl-icon{width:38px;height:38px;border-radius:10px;background:var(--soft);color:var(--primary);display:inline-flex;align-items:center;justify-content:center;flex:none;font-weight:800}
.cl-icon.wa{background:#DCFCE7;color:#15803D}
.contact-line small{display:block;color:var(--muted);font-size:12px;font-weight:600}
.contact-line strong{display:block;font-size:14.5px}
.contact-line em{display:block;font-style:normal;font-size:12px;color:var(--primary);margin-top:4px;font-weight:600}
.cta-band{padding:64px 0;background:var(--primary);color:var(--on-primary)}
.cta-inner{display:flex;align-items:center;justify-content:space-between;gap:32px;flex-wrap:wrap}
.cta-band h2{color:inherit;font-size:clamp(24px,3vw,36px);margin-bottom:10px}
.cta-band p{margin:0;opacity:.88;max-width:620px}
.site-footer{background:var(--surface);border-top:1px solid var(--border);padding:56px 0 36px}
.footer-grid{display:grid;grid-template-columns:1.4fr 1fr 1fr;gap:36px;margin-bottom:32px}
.footer-grid h4{font-size:14px;margin-bottom:14px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
.footer-links{list-style:none;padding:0;margin:0;display:grid;gap:9px;font-size:14px}
.footer-links a{color:var(--muted)}
.footer-links a:hover{color:var(--primary)}
.footer-bottom{border-top:1px solid var(--border);padding-top:22px;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;font-size:12.5px;color:var(--muted)}
.footer-pay{display:flex;gap:5px;flex-wrap:wrap}
.mobile-bottom-bar{display:none}
.lightbox-modal{position:fixed;inset:0;z-index:120;background:rgba(10,15,20,.88);display:none;align-items:center;justify-content:center;padding:24px}
.lightbox-modal.is-open{display:flex}
.lightbox-inner{max-width:920px;width:100%;background:var(--surface);border-radius:var(--card-radius);overflow:hidden}
.lightbox-inner img{max-height:78vh;width:100%;object-fit:contain;background:#111}
.lightbox-bar{display:flex;justify-content:space-between;align-items:center;padding:12px 16px}
/* Cart drawer & checkout */
.cart-backdrop{position:fixed;inset:0;z-index:80;background:rgba(12,18,24,.48);backdrop-filter:blur(2px);opacity:0;pointer-events:none;transition:opacity .2s}
.cart-backdrop.is-open{opacity:1;pointer-events:auto}
.cart-drawer{position:fixed;top:0;right:0;bottom:0;z-index:90;width:min(470px,100vw);background:var(--surface);color:var(--text);box-shadow:-16px 0 48px rgba(0,0,0,.18);transform:translateX(102%);transition:transform .28s cubic-bezier(.2,.8,.2,1);display:flex;flex-direction:column;border-left:1px solid var(--border)}
.cart-drawer.is-open{transform:translateX(0)}
.drawer-head{display:flex;align-items:center;justify-content:space-between;padding:18px 22px;border-bottom:1px solid var(--border);flex:none}
.drawer-head h3{margin:0;font-size:19px;font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.icon-close{background:none;border:1px solid var(--border);border-radius:10px;width:36px;height:36px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
.drawer-body{flex:1;overflow-y:auto;padding:20px 22px;-webkit-overflow-scrolling:touch}
.drawer-foot{flex:none;border-top:1px solid var(--border);padding:16px 22px;background:var(--surface)}
.cart-line{display:grid;grid-template-columns:1fr auto;gap:10px;padding:14px 0;border-bottom:1px solid var(--border)}
.cart-line-title{font-weight:700;font-size:14.5px}
.cart-line-meta{font-size:13px;color:var(--muted)}
.qty-controls{display:inline-flex;align-items:center;gap:10px;border:1px solid var(--border);border-radius:999px;padding:3px 8px}
.qty-btn{border:none;background:none;width:26px;height:26px;font-size:18px;cursor:pointer;font-weight:700;color:var(--primary);border-radius:50%}
.qty-val{font-weight:700;font-size:13.5px;min-width:18px;text-align:center}
.summary-row{display:flex;justify-content:space-between;align-items:center;font-size:14px;margin-bottom:8px;color:var(--muted)}
.summary-total{display:flex;justify-content:space-between;align-items:center;font-size:19px;font-weight:800;padding-top:12px;border-top:1px solid var(--border);margin-top:12px;margin-bottom:14px}
.pay-methods{display:grid;gap:9px;margin:14px 0 16px}
.pay-opt{display:flex;align-items:flex-start;gap:11px;padding:12px 14px;border:1.5px solid var(--border);border-radius:var(--radius);cursor:pointer;background:var(--surface)}
.pay-opt:has(input:checked){border-color:var(--primary);background:var(--soft)}
.pay-opt input{margin-top:4px;accent-color:var(--primary)}
.pay-opt strong{display:block;font-size:14px}
.pay-opt small{display:block;color:var(--muted);font-size:12px}
.mini-ops{display:flex;gap:4px;flex-wrap:wrap;margin-top:5px}
.co-alert{background:#FFFBEB;border:1px solid #FDE68A;color:#92400E;border-radius:var(--radius);padding:12px 14px;font-size:13.5px;margin-bottom:14px}
.co-error{background:#FEF2F2;border:1px solid #FECACA;color:#991B1B;border-radius:var(--radius);padding:12px 14px;font-size:13.5px;margin-bottom:14px}
.done-card{text-align:center;padding:18px 0}
.done-check{width:62px;height:62px;border-radius:50%;background:#DCFCE7;color:#15803D;display:flex;align-items:center;justify-content:center;margin:0 auto 16px}
.ref-code{display:inline-block;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--soft);color:var(--primary);padding:8px 14px;border-radius:10px;font-weight:800;margin:10px 0 16px;font-size:15px}
@media(max-width:960px){
  .hero-grid{grid-template-columns:1fr;gap:36px}
  .hero-photo-card .img-wrap{height:auto;aspect-ratio:4/3}
  .hero-float-card{left:14px;bottom:-16px}
  .booking-grid,.contact-grid{grid-template-columns:1fr;gap:32px}
  .footer-grid{grid-template-columns:1fr 1fr}
}
@media(max-width:760px){
  .container{padding:0 18px}
  .topbar-right{display:none}
  .topbar-inner{justify-content:center}
  .main-nav,.header-cart{display:none}
  .nav-toggle{display:inline-flex}
  .header-inner{min-height:66px;gap:10px}
  .brand-name{font-size:17px;max-width:200px}
  .brand-tagline{display:none}
  .hero-split{padding:40px 0 52px}
  .hero-centered{padding-top:40px}
  .hero-actions{flex-direction:column;align-items:stretch}
  .hero-actions .btn{width:100%}
  .hero-center-inner .hero-actions{align-items:center}
  .hero-center-media>.img-wrap{aspect-ratio:4/3}
  .section{padding:56px 0}
  .product-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
  .product-body{padding:12px}
  .product-body h3{font-size:14.5px}
  .product-desc{display:none}
  .price{font-size:16.5px}
  .product-actions{flex-direction:column}
  .product-actions .btn{width:100%;font-size:12px;padding:8px 8px;white-space:normal}
  .search-wrap,.search-wrap input{width:100%}
  .form-row-2{grid-template-columns:1fr}
  .form-card{padding:20px}
  .footer-grid{grid-template-columns:1fr;gap:24px}
  body{padding-bottom:72px}
  .mobile-bottom-bar{position:fixed;left:0;right:0;bottom:0;z-index:50;display:flex;gap:10px;padding:10px 14px calc(10px + env(safe-area-inset-bottom,0px));background:var(--surface);border-top:1px solid var(--border);box-shadow:0 -8px 24px rgba(0,0,0,.06)}
  .mobile-bottom-bar .btn{flex:1;padding:12px 12px;font-size:13.5px}
}
@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important;animation:none!important}}
`;
}

function buildClientScript(
  bp: SiteBlueprint,
  siteKey: string,
  apiBase: string,
  catalog: Map<string, CatalogItem>,
  previewMode: boolean,
  merchantWhatsapp: string | null,
): string {
  const catalogObj: Record<string, CatalogItem> = {};
  for (const [id, item] of catalog.entries()) catalogObj[id] = item;
  const methods = BF_PAYMENT_METHODS.filter((m) => bp.payment.methods.includes(m.id)).map((m) => ({
    id: m.id, shortLabel: m.shortLabel, label: m.label, color: m.color, textColor: m.textColor,
  }));
  const cfg = {
    siteKey,
    apiBase,
    brandName: bp.brand.name,
    isPreview: previewMode,
    previewMode,
    currency: 'XOF',
    allowCod: bp.payment.allowCod,
    allowWhatsapp: bp.payment.allowWhatsapp,
    pickupEnabled: bp.payment.pickupEnabled,
    deliveryEnabled: bp.payment.deliveryEnabled,
    deliveryZones: bp.payment.deliveryZones,
    merchantWhatsapp,
    methods,
  };

  // Written without JS template literals so French quotes/apostrophes never
  // break script strings and TypeScript never interpolates client variables.
  const clientJs = `
(function(){
  'use strict';
  var CFG = ${safeJson(cfg)};
  var CATALOG = ${safeJson(catalogObj)};
  var LS_KEY = 'aiw_cart_' + CFG.siteKey;
  var paymentState = {
    paymentsConfigured: ${bp.payment ? 'true' : 'false'},
    allowCod: CFG.allowCod,
    allowWhatsapp: CFG.allowWhatsapp,
    pickupEnabled: CFG.pickupEnabled,
    deliveryEnabled: CFG.deliveryEnabled,
    deliveryZones: CFG.deliveryZones
  };
  var configLoadedAt = 0;
  var checkoutInFlight = false;

  function $(sel, root){ return (root || document).querySelector(sel); }
  function $$(sel, root){ return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function escHtml(s){
    return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  }
  function fmtXof(n){
    var num = Math.round(Number(n) || 0);
    return String(num).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ' ') + ' FCFA';
  }
  function normalizePhoneLocal(raw){
    var digits = String(raw || '').replace(/\\D/g, '');
    if (!digits) return null;
    if (digits.indexOf('00226') === 0) digits = digits.slice(5);
    else if (digits.indexOf('226') === 0) digits = digits.slice(3);
    if (/^\\d{8,9}$/.test(digits)) return '+226' + digits;
    if (String(raw).charAt(0) === '+' && digits.length >= 10 && digits.length <= 15) return '+' + digits;
    return null;
  }
  function fetchJson(url, opts, timeoutMs){
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function(){ if (controller) controller.abort(); }, timeoutMs || 40000);
    var options = opts || {};
    if (controller) options.signal = controller.signal;
    return fetch(url, options).then(function(res){
      return res.text().then(function(text){
        var data = {};
        try { data = text ? JSON.parse(text) : {}; } catch(e) { data = { error: text }; }
        return { ok: res.ok, status: res.status, data: data };
      });
    }).finally(function(){ clearTimeout(timer); });
  }

  // Remove broken external images cleanly so the designed SVG fallback underneath shows.
  window.addEventListener('error', function(ev){
    var t = ev.target;
    if (t && t.tagName === 'IMG') t.style.display = 'none';
  }, true);

  // Sticky header shadow & mobile nav
  var header = $('.site-header');
  window.addEventListener('scroll', function(){
    if (header) header.classList.toggle('is-scrolled', window.scrollY > 10);
  }, { passive: true });
  var navToggle = $('[data-nav-toggle]');
  if (navToggle) navToggle.addEventListener('click', function(){
    var m = $('#site-mobile-nav');
    if (m) m.classList.toggle('is-open');
    navToggle.setAttribute('aria-expanded', m && m.classList.contains('is-open') ? 'true' : 'false');
  });

  // Minimum date on booking inputs = today
  var today = new Date();
  var isoToday = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
  $$('[data-date-min]').forEach(function(input){ input.min = isoToday; if (!input.value) input.value = isoToday; });

  // Catalog search & category filters
  $$('[data-catalog-block]').forEach(function(block){
    var search = $('[data-catalog-search]', block);
    var activeCat = '__all';
    function applyFilter(){
      var q = search ? search.value.trim().toLowerCase() : '';
      var cards = $$('[data-product-card]', block);
      var shown = 0;
      cards.forEach(function(card){
        var catOk = activeCat === '__all' || card.getAttribute('data-category') === activeCat;
        var textOk = !q || (card.getAttribute('data-search-text') || '').indexOf(q) !== -1;
        var visible = catOk && textOk;
        card.hidden = !visible;
        if (visible) shown++;
      });
      var empty = $('[data-empty-filter]', block);
      if (empty) empty.hidden = shown !== 0;
    }
    if (search) search.addEventListener('input', applyFilter);
    $$('[data-cat-filter]', block).forEach(function(btn){
      btn.addEventListener('click', function(){
        activeCat = btn.getAttribute('data-cat-filter') || '__all';
        $$('[data-cat-filter]', block).forEach(function(b){ b.classList.toggle('is-active', b === btn); });
        applyFilter();
      });
    });
  });

  // Cart storage
  function readCart(){
    try {
      var raw = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
      var clean = {};
      Object.keys(raw || {}).forEach(function(id){
        var q = parseInt(raw[id], 10);
        if (CATALOG[id] && q >= 1 && q <= 20) clean[id] = q;
      });
      return clean;
    } catch(e) { return {}; }
  }
  function saveCart(cart){
    try { localStorage.setItem(LS_KEY, JSON.stringify(cart)); } catch(e) {}
  }
  function cartLines(){
    var cart = readCart();
    return Object.keys(cart).map(function(id){ return { item: CATALOG[id], qty: cart[id] }; });
  }
  function addToCart(id, qty){
    if (!CATALOG[id]) return;
    var cart = readCart();
    cart[id] = Math.min(20, (cart[id] || 0) + (qty || 1));
    saveCart(cart);
    renderCart();
    pulseCartButtons();
  }
  function setQty(id, qty){
    var cart = readCart();
    if (qty <= 0) delete cart[id]; else cart[id] = Math.min(20, qty);
    saveCart(cart);
    renderCart();
  }
  function clearCart(){ saveCart({}); renderCart(); }
  function pulseCartButtons(){
    $$('[data-cart-count]').forEach(function(el){
      el.style.transform = 'scale(1.22)';
      setTimeout(function(){ el.style.transform = ''; }, 180);
    });
  }

  function selectedDeliveryMode(){
    var checked = $('input[name="aiw-delivery-mode"]:checked');
    return checked ? checked.value : 'delivery';
  }
  function currentTotals(){
    var lines = cartLines();
    var subtotal = lines.reduce(function(s, l){ return s + l.item.priceXof * l.qty; }, 0);
    var mode = selectedDeliveryMode();
    var zones = paymentState.deliveryZones || [];
    var idxInput = $('#aiw-zone-select');
    var idx = idxInput ? parseInt(idxInput.value, 10) : 0;
    var fee = 0;
    var zoneLabel = 'Retrait sur place';
    if (mode === 'delivery' && paymentState.deliveryEnabled && zones.length) {
      if (!(idx >= 0 && idx < zones.length)) idx = 0;
      fee = zones[idx] ? zones[idx].feeXof : 0;
      zoneLabel = zones[idx] ? zones[idx].label : '';
    }
    return { lines: lines, subtotal: subtotal, fee: mode === 'delivery' ? fee : 0, total: subtotal + (mode === 'delivery' ? fee : 0), mode: mode, zoneIndex: idx, zoneLabel: zoneLabel };
  }

  function buildLocalWhatsapp(ref){
    if (!CFG.merchantWhatsapp) return null;
    var t = currentTotals();
    var parts = ['Bonjour ' + CFG.brandName + ',', 'Nouvelle commande ' + (ref || '') + ' :'];
    t.lines.forEach(function(l){ parts.push('- ' + l.qty + ' x ' + l.item.title + ' : ' + fmtXof(l.item.priceXof * l.qty)); });
    parts.push(t.mode === 'delivery' ? 'Livraison : ' + t.zoneLabel + ' (' + fmtXof(t.fee) + ')' : 'Retrait sur place');
    parts.push('Total : ' + fmtXof(t.total));
    return 'https://wa.me/' + CFG.merchantWhatsapp.replace('+','') + '?text=' + encodeURIComponent(parts.join('\\n'));
  }

  function methodBadgeMini(){
    return (CFG.methods || []).slice(0, 4).map(function(m){
      return '<span class="op-badge" style="background:' + escHtml(m.color) + ';color:' + escHtml(m.textColor) + '">' + escHtml(m.shortLabel) + '</span>';
    }).join('');
  }

  function renderPaymentOptions(){
    var container = $('#aiw-pay-methods');
    if (!container) return;
    var current = $('input[name="aiw-pay-method"]:checked');
    var currentVal = current ? current.value : '';
    var opts = [];
    if (paymentState.paymentsConfigured) {
      opts.push({ val: 'mobile_money', title: 'Mobile Money (Orange, Moov, Wave…)', sub: 'Paiement sécurisé par YengaPay — confirmation automatique.', mini: true });
    }
    if (paymentState.allowCod) {
      opts.push({ val: 'cod', title: 'Paiement à la livraison (espèces)', sub: 'Vous réglez au livreur lors de la réception.' });
    }
    if (paymentState.allowWhatsapp) {
      opts.push({ val: 'whatsapp', title: 'Commander sur WhatsApp', sub: 'Envoyez votre récapitulatif au vendeur pour convenir du règlement.' });
    }
    if (!opts.length) {
      container.innerHTML = '<p class="co-alert">Aucun moyen de paiement n\\'est activé pour le moment.</p>';
      return;
    }
    var defaultVal = currentVal && opts.some(function(o){ return o.val === currentVal; }) ? currentVal : opts[0].val;
    container.innerHTML = opts.map(function(o){
      return '<label class="pay-opt"><input type="radio" name="aiw-pay-method" value="' + o.val + '" ' + (o.val === defaultVal ? 'checked' : '') + '><span><strong>' + escHtml(o.title) + '</strong><small>' + escHtml(o.sub) + '</small>' + (o.mini ? '<span class="mini-ops">' + methodBadgeMini() + '</span>' : '') + '</span></label>';
    }).join('');
    $$('input[name="aiw-pay-method"]', container).forEach(function(r){
      r.addEventListener('change', updateCheckoutSummary);
    });

    var notice = $('#aiw-momo-notice');
    if (notice) notice.hidden = paymentState.paymentsConfigured;
  }

  function renderZoneSelect(){
    var wrap = $('#aiw-delivery-wrap');
    var sel = $('#aiw-zone-select');
    var pickupWrap = $('#aiw-pickup-radio-wrap');
    if (!wrap || !sel) return;
    var zones = paymentState.deliveryZones || [];
    if (!paymentState.deliveryEnabled || !zones.length) {
      wrap.hidden = true;
      if (pickupWrap) pickupWrap.hidden = true;
      return;
    }
    var prevVal = sel.value;
    wrap.hidden = false;
    sel.innerHTML = zones.map(function(z, i){
      return '<option value="' + i + '">' + escHtml(z.label) + (z.feeXof > 0 ? ' — ' + fmtXof(z.feeXof) : ' — Gratuit') + '</option>';
    }).join('');
    if (prevVal && parseInt(prevVal, 10) < zones.length) sel.value = prevVal;
    if (pickupWrap) pickupWrap.hidden = !paymentState.pickupEnabled;
  }

  function updateCheckoutSummary(){
    var t = currentTotals();
    var subEl = $('#aiw-sum-sub');
    var feeRow = $('#aiw-sum-fee-row');
    var feeEl = $('#aiw-sum-fee');
    var totEl = $('#aiw-sum-total');
    if (subEl) subEl.textContent = fmtXof(t.subtotal);
    if (feeRow) feeRow.hidden = t.mode === 'pickup';
    if (feeEl) feeEl.textContent = fmtXof(t.fee);
    if (totEl) totEl.textContent = fmtXof(t.total);
    var deliveryAddr = $('#aiw-address-field');
    if (deliveryAddr) deliveryAddr.hidden = t.mode !== 'delivery';

    var pm = $('input[name="aiw-pay-method"]:checked');
    var method = pm ? pm.value : (paymentState.paymentsConfigured ? 'mobile_money' : 'cod');
    var btnLabel = $('#aiw-submit-label');
    if (btnLabel) {
      if (method === 'mobile_money') btnLabel.textContent = 'Payer ' + fmtXof(t.total) + ' en Mobile Money';
      else if (method === 'whatsapp') btnLabel.textContent = 'Envoyer la commande sur WhatsApp';
      else btnLabel.textContent = 'Confirmer la commande · ' + fmtXof(t.total);
    }
  }

  function renderCart(){
    var t = currentTotals();
    $$('[data-cart-count]').forEach(function(el){ el.textContent = String(t.lines.reduce(function(s, l){ return s + l.qty; }, 0)); });
    var list = $('#aiw-cart-lines');
    if (!list) return;
    if (!t.lines.length) {
      list.innerHTML = '<div style="text-align:center;padding:36px 10px;color:var(--muted)"><p style="font-weight:700;margin-bottom:6px;color:var(--text)">Votre panier est vide</p><p style="font-size:14px">Parcourez le catalogue et ajoutez vos articles préférés.</p></div>';
    } else {
      list.innerHTML = t.lines.map(function(l){
        return '<div class="cart-line"><div><div class="cart-line-title">' + escHtml(l.item.title) + '</div><div class="cart-line-meta">' + fmtXof(l.item.priceXof) + ' l\\'unité</div><div class="qty-controls" style="margin-top:8px;width:max-content"><button type="button" class="qty-btn" data-qty-id="' + escHtml(l.item.id) + '" data-qty-delta="-1" aria-label="Diminuer">−</button><span class="qty-val">' + l.qty + '</span><button type="button" class="qty-btn" data-qty-id="' + escHtml(l.item.id) + '" data-qty-delta="1" aria-label="Augmenter">+</button></div></div><strong style="white-space:nowrap">' + fmtXof(l.item.priceXof * l.qty) + '</strong></div>';
      }).join('');
      $$('[data-qty-id]', list).forEach(function(b){
        b.addEventListener('click', function(){
          var id = b.getAttribute('data-qty-id');
          var delta = parseInt(b.getAttribute('data-qty-delta'), 10) || 0;
          var cur = readCart()[id] || 0;
          setQty(id, cur + delta);
        });
      });
    }
    var subTotalEl = $('#aiw-cart-total');
    if (subTotalEl) subTotalEl.textContent = fmtXof(t.subtotal);
    var goBtn = $('#aiw-go-checkout');
    if (goBtn) goBtn.disabled = t.lines.length === 0;
    updateCheckoutSummary();
  }

  function showStep(step){
    var map = { cart: '#aiw-step-cart', checkout: '#aiw-step-checkout', done: '#aiw-step-done' };
    Object.keys(map).forEach(function(k){
      var el = $(map[k]);
      if (el) el.hidden = (k !== step);
    });
    var backBtn = $('#aiw-back-cart');
    if (backBtn) backBtn.hidden = (step !== 'checkout');
    var foot = $('#aiw-cart-foot');
    if (foot) foot.hidden = (step !== 'cart');
    var title = $('#aiw-drawer-title');
    if (title) title.textContent = step === 'checkout' ? 'Finaliser la commande' : step === 'done' ? 'Commande confirmée' : 'Votre panier';
  }

  function openDrawer(step){
    renderPaymentOptions();
    renderZoneSelect();
    renderCart();
    showStep(step || 'cart');
    var drawer = $('#aiw-cart-drawer');
    var backdrop = $('#aiw-cart-backdrop');
    if (drawer) drawer.classList.add('is-open');
    if (backdrop) backdrop.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    refreshPaymentConfig(false);
  }
  function closeDrawer(){
    var drawer = $('#aiw-cart-drawer');
    var backdrop = $('#aiw-cart-backdrop');
    if (drawer) drawer.classList.remove('is-open');
    if (backdrop) backdrop.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  function refreshPaymentConfig(force){
    if (!force && Date.now() - configLoadedAt < 10000) return;
    configLoadedAt = Date.now();
    fetchJson(CFG.apiBase + '/api/public/sites/' + encodeURIComponent(CFG.siteKey) + '/payment-config', { method: 'GET', credentials: 'omit' }, 10000)
      .then(function(res){
        if (!res.ok || !res.data) return;
        var d = res.data;
        paymentState.paymentsConfigured = Boolean(d.paymentsConfigured);
        paymentState.allowCod = Boolean(d.allowCod);
        paymentState.allowWhatsapp = Boolean(d.allowWhatsapp);
        paymentState.pickupEnabled = Boolean(d.pickupEnabled);
        paymentState.deliveryEnabled = Boolean(d.deliveryEnabled);
        if (Array.isArray(d.deliveryZones) && d.deliveryZones.length) paymentState.deliveryZones = d.deliveryZones;
        renderPaymentOptions();
        renderZoneSelect();
        updateCheckoutSummary();
      })
      .catch(function(){ /* keep embedded fallback config offline */ });
  }

  // Wire global cart controls
  document.addEventListener('click', function(ev){
    var addBtn = ev.target && ev.target.closest ? ev.target.closest('[data-add-item]') : null;
    if (addBtn) {
      ev.preventDefault();
      addToCart(addBtn.getAttribute('data-add-item'), 1);
      openDrawer('cart');
      return;
    }
    var buyBtn = ev.target && ev.target.closest ? ev.target.closest('[data-buy-now]') : null;
    if (buyBtn) {
      ev.preventDefault();
      addToCart(buyBtn.getAttribute('data-buy-now'), 1);
      openDrawer('checkout');
      return;
    }
    var openBtn = ev.target && ev.target.closest ? ev.target.closest('[data-open-cart]') : null;
    if (openBtn) { ev.preventDefault(); openDrawer('cart'); return; }
    var closeBtn = ev.target && ev.target.closest ? ev.target.closest('[data-close-cart]') : null;
    if (closeBtn) { ev.preventDefault(); closeDrawer(); return; }
    var lightbox = ev.target && ev.target.closest ? ev.target.closest('[data-lightbox]') : null;
    if (lightbox) {
      var lb = $('#aiw-lightbox');
      var lbImg = $('#aiw-lightbox-img');
      if (lb && lbImg) {
        lbImg.src = lightbox.getAttribute('data-lightbox');
        var cap = $('#aiw-lightbox-caption');
        if (cap) cap.textContent = lightbox.getAttribute('data-caption') || '';
        lb.classList.add('is-open');
      }
    }
  });
  var lbClose = $('#aiw-lightbox-close');
  if (lbClose) lbClose.addEventListener('click', function(){ var lb = $('#aiw-lightbox'); if (lb) lb.classList.remove('is-open'); });
  document.addEventListener('keydown', function(ev){
    if (ev.key === 'Escape') { closeDrawer(); var lb = $('#aiw-lightbox'); if (lb) lb.classList.remove('is-open'); }
  });

  var backdrop = $('#aiw-cart-backdrop');
  if (backdrop) backdrop.addEventListener('click', closeDrawer);
  var goCheckout = $('#aiw-go-checkout');
  if (goCheckout) goCheckout.addEventListener('click', function(){
    renderPaymentOptions();
    renderZoneSelect();
    updateCheckoutSummary();
    showStep('checkout');
  });
  var backCart = $('#aiw-back-cart');
  if (backCart) backCart.addEventListener('click', function(){ showStep('cart'); renderCart(); });
  var zoneSel = $('#aiw-zone-select');
  if (zoneSel) zoneSel.addEventListener('change', updateCheckoutSummary);
  $$('input[name="aiw-delivery-mode"]').forEach(function(r){ r.addEventListener('change', updateCheckoutSummary); });

  // Checkout submission — prices are never sent by the browser.
  var checkoutForm = $('#aiw-checkout-form');
  if (checkoutForm) checkoutForm.addEventListener('submit', function(ev){
    ev.preventDefault();
    if (checkoutInFlight) return;
    var errBox = $('#aiw-checkout-error');
    var showErr = function(msg, waUrl){
      if (!errBox) return;
      errBox.hidden = false;
      errBox.className = 'co-error';
      errBox.textContent = msg + ' ';
      if (waUrl) {
        var a = document.createElement('a');
        a.href = waUrl; a.target = '_blank'; a.rel = 'noopener';
        a.style.fontWeight = '700'; a.style.textDecoration = 'underline'; a.textContent = 'Continuer sur WhatsApp →';
        errBox.appendChild(a);
      }
    };
    if (errBox) errBox.hidden = true;

    var fd = new FormData(checkoutForm);
    var name = String(fd.get('customerName') || '').trim();
    var phone = normalizePhoneLocal(fd.get('customerPhone'));
    var t = currentTotals();
    if (!t.lines.length) { showErr('Votre panier est vide.'); showStep('cart'); return; }
    if (name.length < 2) { showErr('Veuillez saisir votre nom complet.'); return; }
    if (!phone) { showErr('Numéro de téléphone invalide (exemple : 70 12 34 56 ou +226 70 12 34 56).'); return; }

    var pm = $('input[name="aiw-pay-method"]:checked');
    var paymentMethod = pm ? pm.value : (paymentState.paymentsConfigured ? 'mobile_money' : 'cod');
    var payload = {
      items: t.lines.map(function(l){ return { id: l.item.id, quantity: l.qty }; }),
      customerName: name,
      customerPhone: phone,
      customerEmail: String(fd.get('customerEmail') || '').trim(),
      deliveryMode: t.mode,
      deliveryZoneIndex: t.zoneIndex,
      deliveryAddress: String(fd.get('deliveryAddress') || '').trim(),
      notes: String(fd.get('notes') || '').trim(),
      paymentMethod: paymentMethod,
      website: String(fd.get('website') || '')
    };

    checkoutInFlight = true;
    var submitBtn = $('#aiw-submit-order');
    var origHtml = submitBtn ? submitBtn.innerHTML : '';
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = paymentMethod === 'mobile_money' ? 'Connexion sécurisée à YengaPay…' : 'Enregistrement de votre commande…'; }

    fetchJson(CFG.apiBase + '/api/public/sites/' + encodeURIComponent(CFG.siteKey) + '/checkout' + (CFG.isPreview ? '?preview=1' : ''), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify(payload)
    }, 40000).then(function(res){
      var d = res.data || {};
      if (!res.ok || d.ok === false) {
        if (d.code === 'MOBILE_MONEY_NOT_CONFIGURED') {
          paymentState.paymentsConfigured = false;
          renderPaymentOptions();
          updateCheckoutSummary();
        }
        var localWa = buildLocalWhatsapp(null);
        showErr(d.error || 'Le paiement n\\'a pas pu démarrer. Réessayez ou choisissez WhatsApp.', d.whatsappUrl || localWa);
        return;
      }
      try { localStorage.setItem('aiw_last_order_' + CFG.siteKey, d.reference || ''); } catch(e) {}
      if (d.checkoutUrl) {
        if (CFG.previewMode) {
          var msg = $('#aiw-preview-pay-msg');
          if (msg) msg.hidden = false;
        }
        showStep('checkout');
        showErr('Redirection vers la page de paiement sécurisée YengaPay…');
        if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = '<a href="' + escHtml(d.checkoutUrl) + '" style="color:inherit;text-decoration:underline">Ouvrir la page de paiement Mobile Money</a>'; submitBtn.style.background = '#15803D'; }
        setTimeout(function(){ window.location.href = d.checkoutUrl; }, 700);
        return;
      }
      clearCart();
      var done = $('#aiw-done-content');
      if (done) {
        var waBtn = d.whatsappUrl ? '<a class="btn btn-wa btn-block btn-lg" style="margin-top:12px" target="_blank" rel="noopener" href="' + escHtml(d.whatsappUrl) + '">Envoyer le récapitulatif sur WhatsApp</a>' : '';
        done.innerHTML = '<div class="done-card"><div class="done-check">✓</div><h3 style="margin-bottom:8px">Merci ' + escHtml(name.split(' ')[0]) + ' !</h3><p style="color:var(--muted);font-size:14px">' + escHtml(d.message || 'Votre commande a bien été enregistrée.') + '</p><div class="ref-code">' + escHtml(d.reference || '') + '</div><p style="font-weight:800;font-size:18px">' + fmtXof(d.amountXof || t.total) + '</p><div style="display:grid;gap:10px;margin-top:14px"><a class="btn btn-primary btn-block" target="_blank" rel="noopener" href="' + escHtml(d.orderStatusUrl || (CFG.apiBase + '/sites/order-status?reference=' + encodeURIComponent(d.reference || ''))) + '">Suivre ma commande</a>' + waBtn + '<button type="button" class="btn btn-outline btn-block" data-close-cart>Continuer mes achats</button></div></div>';
      }
      showStep('done');
    }).catch(function(){
      showErr('Connexion internet instable ou serveur injoignable. Vérifiez votre réseau et réessayez.', buildLocalWhatsapp(null));
    }).finally(function(){
      checkoutInFlight = false;
      if (submitBtn && submitBtn.querySelector('a') === null) { submitBtn.disabled = false; submitBtn.innerHTML = origHtml; updateCheckoutSummary(); }
    });
  });

  // Contact & booking forms
  $$('form[data-site-form]').forEach(function(form){
    form.addEventListener('submit', function(ev){
      ev.preventDefault();
      var kind = form.getAttribute('data-site-form') || 'contact';
      var fd = new FormData(form);
      var body = {
        type: kind,
        name: String(fd.get('name') || '').trim(),
        phone: String(fd.get('phone') || '').trim(),
        service: String(fd.get('service') || ''),
        preferredDate: String(fd.get('preferredDate') || ''),
        preferredTime: String(fd.get('preferredTime') || ''),
        message: String(fd.get('message') || '').trim(),
        website: String(fd.get('website') || '')
      };
      var fb = $('.form-feedback', form);
      var btn = $('button[type="submit"]', form);
      if (!body.name || body.name.length < 2 || !normalizePhoneLocal(body.phone)) {
        if (fb) { fb.className = 'form-feedback feedback-err'; fb.textContent = 'Merci de saisir votre nom et un numéro de téléphone valide (8 chiffres).'; }
        return;
      }
      var orig = btn ? btn.textContent : '';
      if (btn) { btn.disabled = true; btn.textContent = 'Envoi en cours…'; }
      fetchJson(CFG.apiBase + '/api/public/sites/' + encodeURIComponent(CFG.siteKey) + '/submissions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit', body: JSON.stringify(body)
      }, 20000).then(function(res){
        var d = res.data || {};
        if (!res.ok || d.ok === false) {
          if (fb) { fb.className = 'form-feedback feedback-err'; fb.textContent = d.error || "Impossible d'envoyer pour le moment. Réessayez ou écrivez-nous sur WhatsApp."; }
          return;
        }
        var waExtra = '';
        if (CFG.merchantWhatsapp) {
          var lines = ['Bonjour, ' + (kind === 'booking' ? 'demande de rendez-vous' : 'message') + ' (' + (d.reference || '') + ')', 'Nom : ' + body.name, 'Tél : ' + body.phone];
          if (body.service) lines.push('Service : ' + body.service);
          if (body.preferredDate) lines.push('Date : ' + body.preferredDate + ' ' + body.preferredTime);
          if (body.message) lines.push('Message : ' + body.message);
          waExtra = '<div style="margin-top:10px"><a href="https://wa.me/' + CFG.merchantWhatsapp.replace('+','') + '?text=' + encodeURIComponent(lines.join('\\n')) + '" target="_blank" rel="noopener" style="font-weight:700;color:#15803D">Accélérer en envoyant aussi sur WhatsApp →</a></div>';
        }
        if (fb) { fb.className = 'form-feedback feedback-ok'; fb.innerHTML = '<strong>✓ ' + escHtml(d.message || 'Message bien reçu !') + '</strong>' + waExtra; }
        form.reset();
        $$('[data-date-min]', form).forEach(function(i){ i.value = isoToday; });
      }).catch(function(){
        if (fb) { fb.className = 'form-feedback feedback-err'; fb.textContent = 'Réseau indisponible. Vérifiez votre connexion et réessayez.'; }
      }).finally(function(){
        if (btn) { btn.disabled = false; btn.textContent = orig; }
      });
    });
  });

  // Initial paint
  renderPaymentOptions();
  renderZoneSelect();
  renderCart();

  ${previewMode ? `
  // Preview bridge: keep multi-page navigation inside Studio preview iframe.
  document.addEventListener('click', function(ev){
    var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (!a) return;
    var rawHref = a.getAttribute('href') || '';
    if (!rawHref || rawHref.indexOf('whatsapp') !== -1 || rawHref.indexOf('http') === 0 || rawHref.indexOf('tel:') === 0 || rawHref.indexOf('mailto:') === 0 || a.target === '_blank') return;
    ev.preventDefault();
    var targetPath = '/';
    if (rawHref.indexOf('#') === 0) {
      var el = document.getElementById(rawHref.slice(1));
      if (el) el.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    try {
      var u = new URL(rawHref, document.baseURI);
      var basePath = new URL(document.baseURI).pathname;
      targetPath = u.pathname.indexOf(basePath) === 0 ? '/' + u.pathname.slice(basePath.length).replace(/^\\//, '') : '/';
      if (!targetPath) targetPath = '/';
    } catch(e) {}
    window.parent.postMessage({ source: 'aiw-preview', type: 'navigate', path: targetPath }, '*');
  }, true);
  ` : ''}
})();
`;

  return `<script>window.__SITE_CONFIG__=${safeJson({ ...cfg, previewMode, isPreview: previewMode })};</script><script>${clientJs}</script>`;
}

export function renderSite(
  blueprint: SiteBlueprint,
  options: RenderSiteOptions,
  merchantWhatsappOverride?: string | null,
): RenderedSite {
  const bp = blueprint;
  const catalog = extractPurchasableCatalog(bp);
  const primary = bp.brand.palette.primary;
  const accent = bp.brand.palette.accent;
  const onPrimary = contrastText(primary);
  const css = buildCss(bp, onPrimary);

  const waNumber = merchantWhatsappOverride !== undefined
    ? merchantWhatsappOverride
    : normalizePhoneBf(bp.contact.whatsapp) || normalizePhoneBf(bp.contact.phone);
  const whatsappUrl = waNumber
    ? `https://wa.me/${waNumber.replace('+', '')}?text=${encodeURIComponent(`Bonjour ${bp.brand.name}, je viens de visiter votre site et souhaite passer une commande.`)}`
    : `tel:${(normalizePhoneBf(bp.contact.phone) ?? bp.contact.phone).replace(/\s+/g, '')}`;

  const logoSvg = `<svg viewBox="0 0 44 44" role="img" aria-label="${esc(bp.brand.name)}"><rect width="44" height="44" rx="11" fill="${esc(primary)}"/><path d="M0 34 11 23l11 11 11-11 11 11v10H0z" fill="${esc(accent)}" opacity=".35"/><text x="22" y="27" text-anchor="middle" font-family="Arial,sans-serif" font-size="16" font-weight="700" fill="${onPrimary}">${esc(initials(bp.brand.name))}</text></svg>`;
  const favicon = buildFavicon(bp.brand.name, primary, onPrimary);
  const year = new Date().getFullYear();
  const payMethods = BF_PAYMENT_METHODS.filter((m) => bp.payment.methods.includes(m.id));

  const pages = bp.pages.map((page, pageIndex) => {
    const currentPath = normalizePagePath(page.slug, pageIndex === 0);
    const navLinks = bp.pages.map((p, i) => {
      const pPath = normalizePagePath(p.slug, i === 0);
      const relHref = pPath === '/' ? './' : `.${pPath}`;
      return `<a href="${esc(relHref)}" class="${pPath === currentPath ? 'is-active' : ''}" ${pPath === currentPath ? 'aria-current="page"' : ''}>${esc(p.navLabel)}</a>`;
    }).join('');

    const sectionsHtml = page.sections
      .map((sec, idx) => renderSection(sec, idx, bp, {
        whatsappUrl,
        apiBase: options.publicApiBase.replace(/\/+$/, ''),
        siteKey: options.siteKey,
        onPrimary,
        primary,
        accent,
      }))
      .join('\n');

    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': bp.sector === 'restaurant' ? 'Restaurant' : bp.sector === 'clinique' ? 'MedicalClinic' : bp.sector === 'boutique' || bp.sector === 'cosmetique' || bp.sector === 'artisanat' ? 'Store' : 'LocalBusiness',
      name: bp.brand.name,
      description: bp.seo.description,
      telephone: normalizePhoneBf(bp.contact.phone) ?? bp.contact.phone,
      address: { '@type': 'PostalAddress', addressLocality: bp.contact.city, addressCountry: 'BF', streetAddress: bp.contact.address },
      areaServed: 'BF',
      currenciesAccepted: 'XOF',
      paymentAccepted: 'Orange Money, Moov Money, Wave, Cash on delivery',
    };

    const html = `<!doctype html>
<html lang="${esc(bp.locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<base href="${esc(options.baseHref)}">
<title>${esc(currentPath === '/' ? bp.seo.title : `${page.title} — ${bp.brand.name}`)}</title>
<meta name="description" content="${esc(bp.seo.description)}">
<meta name="keywords" content="${esc(bp.seo.keywords.join(', '))}">
<link rel="canonical" href="__CURRENT_URL__">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(bp.brand.name)}">
<meta property="og:title" content="${esc(currentPath === '/' ? bp.seo.title : page.title)}">
<meta property="og:description" content="${esc(bp.seo.description)}">
${bp.pages[0].sections.find((s) => s.type === 'hero') && (bp.pages[0].sections.find((s) => s.type === 'hero') as { imageUrl?: string })?.imageUrl ? `<meta property="og:image" content="${esc((bp.pages[0].sections.find((s) => s.type === 'hero') as { imageUrl?: string }).imageUrl)}">` : ''}
<meta name="theme-color" content="${esc(primary)}">
<link rel="icon" href="${esc(favicon)}">
<script type="application/ld+json">${safeJson(jsonLd)}</script>
<style>${css}</style>
</head>
<body data-page="${esc(currentPath)}">
<div class="topbar">
  <div class="container topbar-inner">
    <div class="topbar-left"><span>${esc(bp.contact.city)} · Burkina Faso</span><span>Orange Money · Moov Money · Wave</span></div>
    <div class="topbar-right">${bp.contact.hours ? `<span>${esc(bp.contact.hours)}</span>` : ''}<a href="tel:${esc((normalizePhoneBf(bp.contact.phone) ?? bp.contact.phone))}">${esc(formatPhoneBfDisplay(bp.contact.phone))}</a></div>
  </div>
</div>
<header class="site-header">
  <div class="container header-inner">
    <a class="brand-link" href="./" aria-label="Accueil ${esc(bp.brand.name)}">
      <span class="brand-logo">${bp.brand.logoUrl ? `<img src="${esc(bp.brand.logoUrl)}" alt="" style="width:100%;height:100%;object-fit:contain">` : logoSvg}</span>
      <span><span class="brand-name">${esc(bp.brand.name)}</span>${bp.brand.tagline ? `<span class="brand-tagline">${esc(bp.brand.tagline)}</span>` : ''}</span>
    </a>
    <nav class="main-nav" id="site-nav" aria-label="Navigation principale">${navLinks}</nav>
    <div class="header-actions">
      <button type="button" class="header-cart" data-open-cart aria-label="Ouvrir le panier">${icon('bag', 17)} Panier <span class="cart-badge" data-cart-count>0</span></button>
      <button type="button" class="nav-toggle" data-nav-toggle aria-label="Menu" aria-expanded="false" aria-controls="site-mobile-nav"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
    </div>
  </div>
  <nav class="mobile-nav" id="site-mobile-nav" aria-label="Navigation mobile">${navLinks}</nav>
</header>
<main>
${sectionsHtml}
</main>
<footer class="site-footer">
  <div class="container">
    <div class="footer-grid">
      <div>
        <a class="brand-link" href="./" style="margin-bottom:12px"><span class="brand-logo">${logoSvg}</span><span class="brand-name">${esc(bp.brand.name)}</span></a>
        <p style="font-size:14px;color:var(--muted);max-width:360px">${esc(bp.brand.tagline || bp.seo.description)}</p>
        <div class="footer-pay">${payMethods.slice(0, 5).map(operatorBadgeHtml).join('')}</div>
      </div>
      <div>
        <h4>Navigation</h4>
        <ul class="footer-links">${bp.pages.map((p, i) => `<li><a href="${esc(normalizePagePath(p.slug, i === 0) === '/' ? './' : `.${normalizePagePath(p.slug, i === 0)}`)}">${esc(p.navLabel)}</a></li>`).join('')}<li><a href="${esc(whatsappUrl)}" target="_blank" rel="noopener">Commander sur WhatsApp</a></li></ul>
      </div>
      <div>
        <h4>Contact</h4>
        <ul class="footer-links">
          <li>${esc(bp.contact.address)}</li>
          <li><a href="tel:${esc(normalizePhoneBf(bp.contact.phone) ?? bp.contact.phone)}">${esc(formatPhoneBfDisplay(bp.contact.phone))}</a></li>
          ${bp.contact.email ? `<li><a href="mailto:${esc(bp.contact.email)}">${esc(bp.contact.email)}</a></li>` : ''}
          ${bp.contact.hours ? `<li>${esc(bp.contact.hours)}</li>` : ''}
        </ul>
      </div>
    </div>
    <div class="footer-bottom">
      <span>© ${year} ${esc(bp.brand.name)} · Burkina Faso. Tous droits réservés.</span>
      <span>Paiements Mobile Money sécurisés par YengaPay</span>
    </div>
  </div>
</footer>
<div class="mobile-bottom-bar">
  <button type="button" class="btn btn-outline" data-open-cart>${icon('bag', 18)} Panier (<span data-cart-count>0</span>)</button>
  <a class="btn btn-wa" href="${esc(whatsappUrl)}" target="_blank" rel="noopener">${icon('whatsapp', 18)} WhatsApp</a>
</div>

<div class="cart-backdrop" id="aiw-cart-backdrop" aria-hidden="true"></div>
<aside class="cart-drawer" id="aiw-cart-drawer" aria-label="Panier et commande">
  <div class="drawer-head">
    <div style="display:flex;align-items:center;gap:10px">
      <button type="button" class="icon-close" id="aiw-back-cart" hidden aria-label="Retour au panier">←</button>
      <h3 id="aiw-drawer-title">Votre panier</h3>
    </div>
    <button type="button" class="icon-close" data-close-cart aria-label="Fermer">✕</button>
  </div>
  <div class="drawer-body">
    <div id="aiw-step-cart">
      <div id="aiw-cart-lines"></div>
      <p style="font-size:12.5px;color:var(--muted);margin-top:14px">Les frais de livraison sont calculés selon votre zone à l’étape suivante.</p>
    </div>
    <div id="aiw-step-checkout" hidden>
      <div class="co-alert" id="aiw-momo-notice" hidden style="font-size:13px">Le paiement Mobile Money en ligne sera bientôt activé par ce vendeur. Vous pouvez dès maintenant commander en paiement à la livraison ou via WhatsApp.</div>
      <div class="co-alert" id="aiw-preview-pay-msg" hidden>Redirection vers YengaPay Checkout…</div>
      <form id="aiw-checkout-form" novalidate>
        <label class="field"><span>Nom complet *</span><input type="text" name="customerName" required autocomplete="name" placeholder="Ex. Ibrahim Traoré"></label>
        <label class="field"><span>Téléphone (pour la livraison) *</span><input type="tel" name="customerPhone" required inputmode="tel" autocomplete="tel" placeholder="Ex. 70 12 34 56"></label>
        <label class="field"><span>Email (facultatif, pour le reçu)</span><input type="email" name="customerEmail" autocomplete="email" placeholder="vous@exemple.bf"></label>
        <div style="margin:14px 0 6px;font-size:13px;font-weight:700">Mode de réception</div>
        <div class="pay-methods" style="margin-top:6px">
          <label class="pay-opt"><input type="radio" name="aiw-delivery-mode" value="delivery" checked><span><strong>Livraison à domicile</strong><small>Les frais dépendent de votre zone</small></span></label>
          <div id="aiw-pickup-radio-wrap"><label class="pay-opt"><input type="radio" name="aiw-delivery-mode" value="pickup"><span><strong>Retrait sur place (gratuit)</strong><small>${esc(bp.contact.city)} — adresse ci-dessous</small></span></label></div>
        </div>
        <div id="aiw-delivery-wrap">
          <label class="field"><span>Zone / commune de livraison *</span><select name="deliveryZoneIndex" id="aiw-zone-select"></select></label>
          <label class="field" id="aiw-address-field"><span>Quartier / secteur / repère (précis) *</span><input type="text" name="deliveryAddress" placeholder="Ex. Quartier Patte d’Oie, près de la mosquée…"></label>
        </div>
        <label class="field"><span>Note pour le vendeur (facultatif)</span><textarea name="notes" rows="2" placeholder="Couleur, taille, instruction particulière…"></textarea></label>
        <div style="margin-top:16px;font-size:13px;font-weight:700">Comment souhaitez-vous payer ?</div>
        <div class="pay-methods" id="aiw-pay-methods"></div>
        <label class="hp-field" aria-hidden="true">Website<input type="text" name="website" tabindex="-1" autocomplete="off"></label>
        <div class="summary-row"><span>Sous-total</span><strong id="aiw-sum-sub">0 FCFA</strong></div>
        <div class="summary-row" id="aiw-sum-fee-row"><span>Livraison</span><strong id="aiw-sum-fee">0 FCFA</strong></div>
        <div class="summary-total"><span>Total à régler</span><span id="aiw-sum-total">0 FCFA</span></div>
        <div id="aiw-checkout-error" class="co-error" hidden role="alert"></div>
        <button type="submit" class="btn btn-primary btn-block btn-lg" id="aiw-submit-order"><span id="aiw-submit-label">Commander</span></button>
        <p style="text-align:center;font-size:11.5px;color:var(--muted);margin:12px 0 0">Montants en FCFA (XOF) · Paiement vérifié côté serveur par YengaPay</p>
      </form>
    </div>
    <div id="aiw-step-done" hidden>
      <div id="aiw-done-content"></div>
    </div>
  </div>
  <div class="drawer-foot" id="aiw-cart-foot">
    <div class="summary-row" style="font-size:16px;color:var(--text)"><span>Sous-total</span><strong id="aiw-cart-total">0 FCFA</strong></div>
    <button type="button" class="btn btn-primary btn-block btn-lg" id="aiw-go-checkout">Passer la commande →</button>
  </div>
</aside>

<div class="lightbox-modal" id="aiw-lightbox" role="dialog" aria-modal="true">
  <div class="lightbox-inner">
    <img id="aiw-lightbox-img" alt="">
    <div class="lightbox-bar"><span id="aiw-lightbox-caption" style="font-size:14px;color:var(--muted)"></span><button type="button" class="btn btn-outline btn-sm" id="aiw-lightbox-close">Fermer ✕</button></div>
  </div>
</div>

${buildClientScript(bp, options.siteKey, options.publicApiBase.replace(/\/+$/, ''), catalog, Boolean(options.previewMode), waNumber)}
</body>
</html>`;

    return { path: currentPath, html };
  });

  return { pages };
}
