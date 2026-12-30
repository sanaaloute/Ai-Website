'use client';

import { useCallback, useEffect, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { Check, Copy, ExternalLink, Globe, Loader2, Plus, Search, Star, Trash2 } from 'lucide-react';
import {
  SiteDomainRow,
  addProjectDomain,
  checkDomainAvailability,
  getProjectDomains,
  removeProjectDomain,
  setPrimaryProjectDomain,
  updateStudioSlug,
  verifyProjectDomain,
} from '@/lib/api/studio';

interface AvailabilityResult {
  domain: string;
  available: boolean | null;
  note: string;
  registrars: Array<{ name: string; url: string; note: string }>;
}

interface VerifyResult {
  verified: boolean;
  message: string;
  siteUrl?: string;
  checks: Array<{ type: string; name: string; fqdn: string; expected: string; found: string[]; ok: boolean; purpose: string }>;
}

export default function DomainsPanel({ projectId, currentSlug, publicUrl, onSlugUpdated }: { projectId: string; currentSlug: string | null; publicUrl: string; onSlugUpdated?: (slug: string, url: string) => void }) {
  const [slugInput, setSlugInput] = useState(currentSlug ?? '');
  const [slugBusy, setSlugBusy] = useState(false);
  const [domainQuery, setDomainQuery] = useState('');
  const [availability, setAvailability] = useState<AvailabilityResult | null>(null);
  const [availBusy, setAvailBusy] = useState(false);
  const [domains, setDomains] = useState<SiteDomainRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyDomain, setBusyDomain] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [verifyResults, setVerifyResults] = useState<Record<string, VerifyResult>>({});
  const [error, setError] = useState<string | null>(null);
  const [upgradeNeeded, setUpgradeNeeded] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const refreshDomains = useCallback(async () => {
    const res = await getProjectDomains(projectId);
    if (res.ok) setDomains(res.data.domains);
    setLoading(false);
  }, [projectId]);

  useEffect(() => { void refreshDomains(); }, [refreshDomains]);

  const saveSlug = async () => {
    setSlugBusy(true);
    setError(null);
    const res = await updateStudioSlug(projectId, slugInput);
    setSlugBusy(false);
    if (!res.ok) { setError(res.error); return; }
    setNotice(`Adresse gratuite mise à jour : ${res.data.urls.slugUrl}`);
    onSlugUpdated?.(res.data.slug, res.data.urls.slugUrl);
  };

  const checkAvailability = async () => {
    setAvailBusy(true);
    setError(null);
    setAvailability(null);
    setNotice(null);
    const res = await checkDomainAvailability(domainQuery);
    setAvailBusy(false);
    if (!res.ok) { setError(res.error); return; }
    setAvailability(res.data);
  };

  const connectDomain = async (domainToAdd: string) => {
    setAdding(true);
    setError(null);
    setUpgradeNeeded(false);
    const res = await addProjectDomain(projectId, domainToAdd, true);
    setAdding(false);
    if (!res.ok) {
      const code = (res.data as { code?: string } | undefined)?.code;
      if (res.status === 402 || code === 'PLAN_LIMIT') setUpgradeNeeded(true);
      else setError(res.error);
      return;
    }
    setNotice(`${res.data.primaryDomain.hostname} ajouté. Configurez les DNS indiqués ci-dessous puis cliquez sur « Vérifier ».`);
    await refreshDomains();
  };

  const verifyOne = async (domainId: string) => {
    setBusyDomain(domainId);
    setError(null);
    const res = await verifyProjectDomain(projectId, domainId);
    setBusyDomain(null);
    if (!res.ok) { setError(res.error); return; }
    setVerifyResults((m) => ({ ...m, [domainId]: res.data }));
    await refreshDomains();
    if (res.data.verified) setNotice(res.data.message);
  };

  const copy = async (key: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied(null), 1800); } catch { setError('Copie impossible.'); }
  };

  return (
    <div className="space-y-4 p-4 text-xs text-zinc-300">
      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-200">{error}</div>}
      {notice && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-200">{notice}</div>}

      {upgradeNeeded && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-100">
          <p className="font-bold text-white">Nom de domaine personnalisé (forfait Entreprise)</p>
          <p className="mt-1 leading-relaxed">Reliez votre propre adresse <code>.bf</code> ou <code>.com</code> dès le forfait Entreprise (15 000 FCFA / 30 jours), payable par Mobile Money via YengaPay.</p>
          <Link href="/pricing" className="mt-3 inline-flex items-center gap-1 rounded-xl bg-emerald-500 px-3 py-2 font-bold text-zinc-950 hover:bg-emerald-400">
            Payer par Mobile Money →
          </Link>
        </div>
      )}

      <section className="space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h3 className="flex items-center gap-1.5 font-semibold text-white"><Globe size={15} className="text-emerald-400" /> Adresse gratuite incluse</h3>
        <p className="text-zinc-400">Votre site est déjà en ligne immédiatement sur cette adresse, sans configuration DNS :</p>
        <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-black/30 px-3 py-2">
          <span className="min-w-0 flex-1 break-all text-[11px] text-emerald-200">{publicUrl}</span>
          <button type="button" onClick={() => void copy('pub', publicUrl)} className="shrink-0 rounded bg-white/10 p-1.5 hover:bg-white/20">{copied === 'pub' ? <Check size={12} /> : <Copy size={12} />}</button>
          <a href={publicUrl} target="_blank" rel="noopener noreferrer" className="shrink-0 rounded bg-white/10 p-1.5 hover:bg-white/20"><ExternalLink size={12} /></a>
        </div>
        <label className="block text-zinc-400">Nom de l’adresse (identifiant court)
          <div className="mt-1 flex gap-2">
            <input value={slugInput} onChange={(e) => setSlugInput(e.target.value)} className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-white outline-none" />
            <button type="button" disabled={slugBusy} onClick={() => void saveSlug()} className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 font-semibold text-emerald-200 disabled:opacity-50">Modifier</button>
          </div>
        </label>
      </section>

      <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h3 className="font-semibold text-white">Trouver ou acheter un nom de domaine</h3>
        <p className="text-zinc-400">Choisissez une adresse locale <code>.bf</code> (Afriregister Burkina Faso, paiement local) ou internationale <code>.com</code>.</p>
        <div className="flex gap-2">
          <input value={domainQuery} onChange={(e) => setDomainQuery(e.target.value)} placeholder="Ex. maboutique.bf ou monshop.com" className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-white outline-none focus:border-emerald-400/60" />
          <button type="button" disabled={availBusy || !domainQuery.trim()} onClick={() => void checkAvailability()} className="inline-flex items-center gap-1 rounded-xl bg-white/10 px-3 py-2 font-semibold text-white hover:bg-white/15 disabled:opacity-50">
            {availBusy ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />} Vérifier
          </button>
        </div>
        {availability && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-black/20 p-3">
            <p className={`font-bold ${availability.available === true ? 'text-emerald-300' : availability.available === false ? 'text-red-300' : 'text-amber-200'}`}>
              {availability.available === true ? `✓ ${availability.domain} semble disponible` : availability.available === false ? `✕ ${availability.domain} est déjà pris` : `${availability.domain} — vérification chez le registrar`}
            </p>
            <p className="text-[11px] text-zinc-400">{availability.note}</p>
            <div className="space-y-1.5 pt-1">
              {availability.registrars.map((r) => (
                <a key={r.name} href={r.url} target="_blank" rel="noopener noreferrer" className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-2 hover:border-emerald-400/40">
                  <span><strong className="block text-white">{r.name}</strong><small className="text-[10px] text-zinc-400">{r.note}</small></span>
                  <ExternalLink size={12} className="shrink-0 text-zinc-400" />
                </a>
              ))}
            </div>
          </div>
        )}
        <div className="border-t border-white/10 pt-3">
          <p className="mb-2 text-zinc-400">Vous possédez déjà ce domaine (ou venez de l’acheter) ? Connectez-le :</p>
          <div className="flex gap-2">
            <input value={domainQuery} onChange={(e) => setDomainQuery(e.target.value)} placeholder="mondomaine.bf" className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-white outline-none" />
            <button type="button" disabled={adding || !domainQuery.trim()} onClick={() => void connectDomain(domainQuery)} className="inline-flex items-center gap-1 rounded-xl bg-emerald-500 px-3 py-2 font-bold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50">
              {adding ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} Connecter
            </button>
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="font-semibold text-white">Domaines reliés ({domains.length})</h3>
        {loading ? (
          <p className="text-zinc-500">Chargement…</p>
        ) : domains.length === 0 ? (
          <p className="rounded-xl border border-dashed border-white/10 p-4 text-center text-zinc-500">Aucun domaine personnel relié pour l’instant.</p>
        ) : domains.map((d) => {
          const vr = verifyResults[d.id];
          const checks = vr?.checks;
          const storedRecords = Array.isArray(d.dns_records) ? (d.dns_records as Array<{ type?: string; name?: string; fqdn?: string; expected?: string }>) : [];
          return (
            <div key={d.id} className="space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <strong className="text-sm text-white">{d.hostname}</strong>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {d.status === 'active' && d.dns_verified
                      ? <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">Actif & vérifié</span>
                      : <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-200">En attente DNS</span>}
                    {d.is_primary && <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-zinc-200">Principal</span>}
                    <span className="text-[10px] text-zinc-500">SSL : {d.ssl_status}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {d.status === 'active' && (
                    <a href={`${d.ssl_status === 'local_http' ? 'http' : 'https'}://${d.hostname}`} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-white/10 p-1.5 text-zinc-300 hover:text-white" title="Ouvrir"><ExternalLink size={12} /></a>
                  )}
                  {!d.is_primary && d.dns_verified && (
                    <button type="button" onClick={async () => { await setPrimaryProjectDomain(projectId, d.id); await refreshDomains(); }} className="rounded-lg border border-white/10 p-1.5 text-zinc-300 hover:text-amber-300" title="Définir comme domaine principal"><Star size={12} /></button>
                  )}
                  <button type="button" onClick={async () => { await removeProjectDomain(projectId, d.id); await refreshDomains(); }} className="rounded-lg border border-white/10 p-1.5 text-zinc-400 hover:text-red-300" title="Retirer"><Trash2 size={12} /></button>
                </div>
              </div>

              <p className="text-[11px] text-zinc-400">Enregistrements à ajouter dans votre console DNS (Afriregister, OVH, Cloudflare…) :</p>
              <div className="space-y-1.5">
                {storedRecords.slice(0, 2).map((rec, i) => (
                  <div key={i} className="grid grid-cols-[48px_1fr_auto] items-center gap-2 rounded-lg border border-white/10 bg-black/30 px-2.5 py-2 text-[11px]">
                    <span className="font-bold text-emerald-300">{rec.type}</span>
                    <div className="min-w-0">
                      <div className="text-zinc-400">Nom : <code className="text-zinc-200">{rec.name}</code></div>
                      <div className="break-all text-zinc-300">Valeur : <code>{rec.expected}</code></div>
                    </div>
                    <button type="button" onClick={() => void copy(`${d.id}-${i}`, String(rec.expected ?? ''))} className="rounded bg-white/10 p-1.5 hover:bg-white/20">{copied === `${d.id}-${i}` ? <Check size={11} /> : <Copy size={11} />}</button>
                  </div>
                ))}
              </div>

              <button type="button" disabled={busyDomain === d.id} onClick={() => void verifyOne(d.id)} className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-500/15 py-2 font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50">
                {busyDomain === d.id ? <Loader2 size={13} className="animate-spin" /> : <Globe size={13} />}
                Vérifier le DNS maintenant
              </button>

              {vr && (
                <div className="space-y-1.5 rounded-xl border border-white/10 bg-black/25 p-2.5">
                  <p className={`font-semibold ${vr.verified ? 'text-emerald-300' : 'text-amber-200'}`}>{vr.message}</p>
                  {checks?.map((c, i) => (
                    <div key={i} className={`rounded-lg px-2 py-1.5 text-[10px] ${c.ok ? 'bg-emerald-500/10 text-emerald-200' : 'bg-white/[0.03] text-zinc-400'}`}>
                      <strong>{c.type}</strong> ({c.fqdn}) — {c.ok ? '✓ OK' : 'non détecté'}
                      {c.found.length > 0 && <div className="text-zinc-300">Trouvé : {c.found.join(', ').slice(0, 120)}</div>}
                      {!c.ok && <div>Attendu : {c.expected.slice(0, 80)}</div>}
                    </div>
                  ))}
                  {vr.siteUrl && <a href={vr.siteUrl} target="_blank" rel="noopener noreferrer" className="inline-block pt-1 font-semibold text-emerald-300 underline">Ouvrir le site sur ce domaine ↗</a>}
                </div>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}
