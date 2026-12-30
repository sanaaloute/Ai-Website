'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useRouter, Link } from '@/i18n/navigation';
import { ArrowRight, Check, ExternalLink, Globe, Loader2, Pencil, ShieldCheck, Smartphone, Sparkles, Zap } from 'lucide-react';
import {
  SectorInfo,
  StudioSiteSummary,
  getMyStudioSites,
  getSiteCatalog,
  startStudioGenerationStream,
} from '@/lib/api/studio';
import { useStudioAuth } from './StudioAuthGate';

const QUICK_IDEAS = [
  'Boutique de pagnes Faso Dan Fani et vêtements à Ouagadougou, paiement Mobile Money et livraison par commune',
  'Restaurant maquis à Bobo-Dioulasso : menu en FCFA, commande WhatsApp et paiement Orange Money / Moov',
  'Cabinet dentaire à Ouagadougou avec prise de rendez-vous en ligne et horaires',
  'Centre de formation en informatique à Ouagadougou avec paiement des frais d’inscription via Mobile Money',
];

export default function StudioHomeClient() {
  const { user } = useStudioAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [sectors, setSectors] = useState<SectorInfo[]>([]);
  const [sites, setSites] = useState<StudioSiteSummary[]>([]);
  const [selectedSector, setSelectedSector] = useState<string>('');
  const [prompt, setPrompt] = useState('');
  const [generating, setGenerating] = useState(false);
  const [stages, setStages] = useState<string[]>([]);
  const [readyData, setReadyData] = useState<{ projectId: string; slug: string; urls: { slugUrl: string } } | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const startedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const loadLists = async () => {
    const [cat, list] = await Promise.all([getSiteCatalog(), getMyStudioSites()]);
    if (cat.ok) setSectors(cat.data.sectors);
    if (list.ok) setSites(list.data.sites);
  };

  useEffect(() => {
    void loadLists();
  }, []);

  const beginGeneration = async (promptText: string, sector?: string) => {
    const clean = promptText.trim();
    if (clean.length < 5 || generating) return;
    setGenerating(true);
    setGenError(null);
    setDoneMessage(null);
    setStages(['Analyse de votre activité et choix du design…']);
    setReadyData(null);
    setElapsedSec(0);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);

    await startStudioGenerationStream(
      clean,
      sector,
      {
        onStage: (label) => {
          setStages((prev) => [...prev.slice(-5), label]);
        },
        onReady: (data) => {
          setReadyData({ projectId: data.projectId, slug: data.slug, urls: data.urls });
          setStages((prev) => [...prev, 'Aperçu publié en ligne — personnalisation IA en cours…']);
          void loadLists();
        },
        onDone: (data) => {
          clearInterval(timer);
          setDoneMessage(data.message);
          setStages((prev) => [...prev, '✓ Terminé — ouverture du Studio']);
          setTimeout(() => {
            setGenerating(false);
            router.push(`/studio/${data.projectId}`);
          }, 700);
        },
        onError: (message) => {
          clearInterval(timer);
          setGenError(message);
          setGenerating(false);
        },
      },
      ctrl.signal,
    );
    clearInterval(timer);
  };

  // Resume prompt saved before login or passed from landing page via sessionStorage.
  useEffect(() => {
    if (!user || startedRef.current) return;
    const shouldAutostart = searchParams.get('autostart') === '1';
    let savedPrompt = '';
    let savedSector = '';
    try {
      savedPrompt = sessionStorage.getItem('aiw_studio_prompt') || '';
      savedSector = sessionStorage.getItem('aiw_studio_sector') || '';
      if (savedPrompt && (shouldAutostart || sessionStorage.getItem('aiw_studio_autostart') === '1')) {
        sessionStorage.removeItem('aiw_studio_prompt');
        sessionStorage.removeItem('aiw_studio_sector');
        sessionStorage.removeItem('aiw_studio_autostart');
        startedRef.current = true;
        setPrompt(savedPrompt);
        setSelectedSector(savedSector);
        void beginGeneration(savedPrompt, savedSector || undefined);
        return;
      }
    } catch {
      // sessionStorage unavailable
    }
  }, [user, searchParams]);

  const handleTemplateClick = (sector: SectorInfo) => {
    setSelectedSector(sector.id);
    setPrompt(sector.examplePrompt);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen bg-[#0B0F14] text-white">
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0B0F14]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500 font-black text-zinc-950">A</span>
            <span className="font-bold tracking-tight">AI-Website <span className="text-emerald-400">Studio</span></span>
            <span className="hidden rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 sm:inline">Burkina Faso</span>
          </Link>
          <div className="flex items-center gap-3 text-xs font-semibold text-zinc-300 sm:gap-5">
            <Link href="/pricing" className="hover:text-white">Tarifs Mobile Money</Link>
            <a href="#mes-sites" className="hidden hover:text-white sm:inline">Mes sites</a>
            <span className="hidden max-w-[180px] truncate rounded-full bg-white/5 px-3 py-1.5 text-[11px] text-zinc-400 sm:inline-block">{user?.email}</span>
            <button
              type="button"
              onClick={async () => {
                const { signOut } = await import('@/lib/auth/backendAuth');
                await signOut().catch(() => undefined);
                window.location.href = '/fr/studio';
              }}
              className="rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] text-zinc-400 hover:border-white/20 hover:text-white"
            >
              Quitter
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-20 pt-10 sm:px-6 sm:pt-14">
        <div className="mb-8 max-w-3xl space-y-4">
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
            <Smartphone size={13} /> Orange Money · Moov Money · Wave · Telecel Money
          </span>
          <h1 className="text-3xl font-extrabold leading-tight tracking-tight sm:text-5xl">
            Votre site professionnel, créé en quelques secondes.
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-zinc-400 sm:text-base">
            Décrivez votre boutique, restaurant, cabinet, école ou association. Obtenez un site rapide et moderne avec paiement Mobile Money via YengaPay, commandes WhatsApp, livraison par quartier et nom de domaine personnalisé.
          </p>
        </div>

        {!generating ? (
          <section className="mb-14 rounded-3xl border border-white/10 bg-gradient-to-b from-white/[0.06] to-white/[0.02] p-5 shadow-2xl sm:p-8">
            {genError && (
              <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-200">
                {genError}
                <span className="block text-[11px] text-red-300/80">Vérifiez votre forfait ou réessayez. Vous pouvez aussi modifier un site existant plus bas.</span>
              </div>
            )}
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={4}
              placeholder="Ex. Je vends du beurre de karité pur et des soins naturels à Ouagadougou. Ma boutique s’appelle « Karité Royal », WhatsApp 70 12 34 56. Je veux recevoir les paiements par Orange Money et Moov Money, et livrer dans les quartiers d’Ouaga."
              className="w-full resize-none rounded-2xl border border-white/10 bg-black/30 p-4 text-sm leading-relaxed text-white outline-none transition placeholder:text-zinc-500 focus:border-emerald-400/60 sm:text-base"
            />
            <div className="mt-3 flex flex-wrap gap-2">
              {QUICK_IDEAS.map((idea, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setPrompt(idea)}
                  className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-left text-[11px] text-zinc-400 transition hover:border-emerald-500/40 hover:text-zinc-200"
                >
                  {idea.length > 68 ? `${idea.slice(0, 66)}…` : idea}
                </button>
              ))}
            </div>
            <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-zinc-400">Secteur :</span>
                <select value={selectedSector} onChange={(e) => setSelectedSector(e.target.value)} className="rounded-xl border border-white/10 bg-zinc-900 px-3 py-2 text-xs text-white outline-none">
                  <option value="">Détection automatique</option>
                  {sectors.map((s) => <option key={s.id} value={s.id}>{s.emoji} {s.label}</option>)}
                </select>
              </div>
              <button
                type="button"
                disabled={prompt.trim().length < 5}
                onClick={() => void beginGeneration(prompt, selectedSector || undefined)}
                className="inline-flex items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-6 py-3.5 text-sm font-bold text-zinc-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 disabled:opacity-40"
              >
                <Sparkles size={17} /> Générer mon site <ArrowRight size={16} />
              </button>
            </div>
            <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-zinc-500">
              <span className="flex items-center gap-1"><Zap size={11} className="text-emerald-400" /> Mise en ligne immédiate</span>
              <span className="flex items-center gap-1"><ShieldCheck size={11} className="text-emerald-400" /> Paiements vérifiés côté serveur</span>
              <span>Essai gratuit sans carte bancaire · Prix en FCFA</span>
            </div>
          </section>
        ) : (
          <section className="mb-14 grid gap-6 lg:grid-cols-[360px_1fr]">
            <div className="rounded-3xl border border-white/10 bg-zinc-900/70 p-6">
              <div className="mb-4 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-widest text-emerald-300">Génération en direct</span>
                <span className="font-mono text-xs text-zinc-400">{elapsedSec}s</span>
              </div>
              <h2 className="mb-3 text-xl font-bold">Construction de votre site…</h2>
              <div className="mb-5 flex items-center gap-3 text-xs text-zinc-400">
                {doneMessage ? <Check size={16} className="text-emerald-400" /> : <Loader2 size={16} className="animate-spin text-emerald-400" />}
                <span>{doneMessage || 'Les étapes s’enchaînent automatiquement.'}</span>
              </div>
              <ul className="space-y-2.5">
                {stages.slice(-6).map((s, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs text-zinc-300">
                    <span className="mt-0.5 text-emerald-400">●</span>
                    <span>{s.replace(/^✓\s*/, '')}</span>
                  </li>
                ))}
              </ul>
              {readyData && (
                <div className="mt-6 space-y-3 border-t border-white/10 pt-4">
                  <p className="text-xs text-emerald-200">Bonne nouvelle : votre première version est déjà en ligne !</p>
                  <a href={readyData.urls.slugUrl} target="_blank" rel="noopener noreferrer" className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 text-xs text-emerald-300 hover:bg-white/10">
                    Voir l’URL publique <ExternalLink size={12} />
                  </a>
                  <button
                    type="button"
                    onClick={() => router.push(`/studio/${readyData.projectId}?fromGen=1`)}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-zinc-950 hover:bg-emerald-400"
                  >
                    Entrer dans le Studio maintenant <ArrowRight size={14} />
                  </button>
                </div>
              )}
            </div>
            <div className="overflow-hidden rounded-3xl border border-white/10 bg-zinc-950">
              <div className="flex items-center gap-3 border-b border-white/10 bg-zinc-900 px-4 py-2.5">
                <div className="flex gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-red-400/70" /><span className="h-2.5 w-2.5 rounded-full bg-amber-400/70" /><span className="h-2.5 w-2.5 rounded-full bg-emerald-400/70" /></div>
                <div className="min-w-0 flex-1 truncate rounded-lg bg-black/40 px-3 py-1 text-[11px] text-zinc-400">
                  {readyData ? readyData.urls.slugUrl : 'Préparation de votre adresse web…'}
                </div>
              </div>
              {readyData ? (
                <iframe src={readyData.urls.slugUrl} title="Aperçu en direct de votre site" className="h-[540px] w-full border-0 bg-white" />
              ) : (
                <div className="flex h-[540px] flex-col items-center justify-center gap-3 text-zinc-400">
                  <Loader2 size={30} className="animate-spin text-emerald-400" />
                  <p className="text-sm font-medium">Génération de la mise en page et des premiers articles…</p>
                </div>
              )}
            </div>
          </section>
        )}

        <section id="mes-sites" className="mb-14 scroll-mt-24">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold">Mes sites ({sites.length})</h2>
          </div>
          {sites.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-white/10 p-6 text-center text-xs text-zinc-500">Vos sites créés apparaîtront ici pour pouvoir les modifier, publier ou connecter un domaine à tout moment.</p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {sites.map((s) => (
                <div key={s.id} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 transition hover:border-emerald-400/30">
                  <div className="mb-3 flex items-start justify-between gap-2">
                    <h3 className="font-bold text-white">{s.name}</h3>
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">v{s.publishedVersion}</span>
                  </div>
                  <p className="mb-4 truncate text-xs text-zinc-500">{s.customDomain || s.url}</p>
                  <div className="flex gap-2">
                    <Link href={`/studio/${s.id}`} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 py-2 text-xs font-bold text-zinc-950 hover:bg-emerald-400">
                      <Pencil size={12} /> Modifier
                    </Link>
                    <a href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-xl border border-white/10 px-3 py-2 text-xs text-zinc-300 hover:text-white">
                      <Globe size={12} /> Voir
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section>
          <div className="mb-5 max-w-2xl">
            <span className="text-xs font-bold uppercase tracking-widest text-emerald-300">Modèles locaux</span>
            <h2 className="mt-1 text-2xl font-bold">Pensés pour les réalités du Burkina Faso</h2>
            <p className="mt-1 text-sm text-zinc-400">Chaque modèle inclut les prix en FCFA, les boutons Mobile Money / WhatsApp, le paiement à la livraison et les zones de livraison par commune.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {sectors.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => handleTemplateClick(s)}
                className={`group flex flex-col rounded-2xl border p-4 text-left transition ${selectedSector === s.id ? 'border-emerald-400/60 bg-emerald-500/10' : 'border-white/10 bg-white/[0.03] hover:border-emerald-400/40'}`}
              >
                <span className="mb-3 text-3xl" aria-hidden="true">{s.emoji}</span>
                <h3 className="font-bold text-white">{s.label}</h3>
                <p className="mt-1.5 flex-1 text-xs leading-relaxed text-zinc-400">{s.description}</p>
                <span className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300 group-hover:underline">Choisir ce modèle <ArrowRight size={11} /></span>
              </button>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
