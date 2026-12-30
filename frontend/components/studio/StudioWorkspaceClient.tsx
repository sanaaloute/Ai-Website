'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  CreditCard,
  ExternalLink,
  Globe,
  History,
  Loader2,
  MessageSquare,
  Monitor,
  Package,
  RefreshCw,
  Send,
  ShoppingBag,
  Smartphone,
  Sliders,
} from 'lucide-react';
import {
  SiteBlueprint,
  StudioState,
  getDraftPreview,
  getStudioState,
  publishStudioSite,
  sendStudioChat,
} from '@/lib/api/studio';
import { useStudioAuth } from './StudioAuthGate';
import ContentPanel from './panels/ContentPanel';
import PaymentsPanel from './panels/PaymentsPanel';
import OrdersPanel from './panels/OrdersPanel';
import DomainsPanel from './panels/DomainsPanel';
import VersionsPanel from './panels/VersionsPanel';

type TabId = 'chat' | 'content' | 'payments' | 'orders' | 'domains' | 'versions';

const TABS: Array<{ id: TabId; label: string; icon: typeof MessageSquare }> = [
  { id: 'chat', label: 'Chat IA', icon: MessageSquare },
  { id: 'content', label: 'Contenu', icon: Sliders },
  { id: 'payments', label: 'Paiement', icon: CreditCard },
  { id: 'orders', label: 'Commandes', icon: ShoppingBag },
  { id: 'domains', label: 'Domaine', icon: Globe },
  { id: 'versions', label: 'Versions', icon: History },
];

const SUGGESTIONS = [
  'Change mon numéro WhatsApp en 70 12 34 56',
  'Change la couleur principale en bleu',
  'Ajoute un nouvel article à 7 500 FCFA',
  'Mets les frais de livraison à 1 500 FCFA partout',
];

function pageRelativeHref(slug: string, isFirst: boolean): string {
  if (isFirst) return '/';
  const clean = slug.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  return clean ? `/${clean}` : '/';
}

export default function StudioWorkspaceClient({ projectId }: { projectId: string }) {
  const { requireLogin } = useStudioAuth();
  const searchParams = useSearchParams();
  const [state, setState] = useState<StudioState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>('chat');
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [previewPath, setPreviewPath] = useState('/');
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewNonce, setPreviewNonce] = useState(0);
  const [publishing, setPublishing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [upgradeBanner, setUpgradeBanner] = useState<string | null>(null);

  const [chatMessages, setChatMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string; error?: boolean }>>([
    { role: 'assistant', text: 'Bonjour ! Dites-moi ce que vous voulez modifier (couleurs, textes, prix, articles, numéro WhatsApp, livraison…). Vos changements apparaissent d’abord dans l’aperçu, puis vous cliquez sur « Publier » pour mettre à jour le site en ligne.' },
  ]);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);

  const reloadState = useCallback(async () => {
    const res = await getStudioState(projectId);
    if (res.ok) setState(res.data);
    return res;
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    void reloadState().then((res) => {
      if (cancelled) return;
      if (!res.ok) {
        if (res.status === 401) requireLogin();
        else setLoadError(res.error);
      }
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [reloadState, requireLogin]);

  // When user enters early during initial AI generation, poll for enrichment to finish.
  useEffect(() => {
    if (searchParams.get('fromGen') !== '1') return;
    const id = setInterval(() => { void reloadState(); }, 12_000);
    const stop = setTimeout(() => clearInterval(id), 90_000);
    return () => { clearInterval(id); clearTimeout(stop); };
  }, [searchParams, reloadState]);

  const draftVersion = state?.draftVersion ?? 0;
  useEffect(() => {
    if (!state) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void getDraftPreview(projectId, previewPath).then((res) => {
        if (cancelled || !res.ok) return;
        setPreviewHtml(res.data.html);
        setPreviewPath(res.data.path);
      });
    }, 200);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [projectId, previewPath, draftVersion, previewNonce, state]);

  useEffect(() => {
    const listener = (ev: MessageEvent) => {
      const data = ev.data as { source?: string; type?: string; path?: string } | null;
      if (data && data.source === 'aiw-preview' && data.type === 'navigate' && typeof data.path === 'string') {
        setPreviewPath(data.path || '/');
      }
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  const applyDraft = (bp: SiteBlueprint, hasUnpublishedChanges: boolean, draftVersion: number) => {
    setState((prev) => prev ? {
      ...prev,
      draft: bp,
      draftVersion,
      hasUnpublishedChanges,
      project: { ...prev.project, name: bp.brand.name },
    } : prev);
  };

  const handlePublish = async () => {
    if (!state || publishing) return;
    setPublishing(true);
    setUpgradeBanner(null);
    const res = await publishStudioSite(projectId);
    setPublishing(false);
    if (!res.ok) {
      if (res.status === 401) requireLogin();
      else if (res.status === 402) setUpgradeBanner(res.error);
      else setToast(res.error);
      return;
    }
    setState((prev) => prev ? {
      ...prev,
      published: prev.draft,
      publishedVersion: res.data.publishedVersion,
      publishedAt: new Date().toISOString(),
      hasUnpublishedChanges: false,
    } : prev);
    setToast(`${res.data.message} Votre site en ligne est à jour.`);
    void reloadState();
  };

  const handleChat = async (text: string) => {
    const clean = text.trim();
    if (!clean || chatBusy) return;
    setChatMessages((prev) => [...prev, { role: 'user', text: clean }]);
    setChatInput('');
    setChatBusy(true);
    setUpgradeBanner(null);
    const res = await sendStudioChat(projectId, clean);
    setChatBusy(false);
    if (!res.ok) {
      if (res.status === 401) requireLogin();
      if (res.status === 402) setUpgradeBanner(res.error);
      setChatMessages((prev) => [...prev, { role: 'assistant', text: res.error, error: true }]);
      return;
    }
    setChatMessages((prev) => [...prev, {
      role: 'assistant',
      text: `${res.data.reply}${res.data.hasUnpublishedChanges ? ' (Brouillon à jour — cliquez sur « Publier » en haut pour le mettre en ligne.)' : ' (Déjà publié en ligne !)'}`,
    }]);
    if (res.data.publishedNow) void reloadState();
    else applyDraft(res.data.blueprint, res.data.hasUnpublishedChanges, res.data.draftVersion);
  };

  const pageOptions = useMemo(() => {
    if (!state) return [];
    return state.draft.pages.map((p, i) => ({ label: p.navLabel, path: pageRelativeHref(p.slug, i === 0) }));
  }, [state]);

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#0B0F14] text-sm text-zinc-300">
        <Loader2 size={22} className="mr-3 animate-spin text-emerald-400" /> Chargement de votre site Studio…
      </div>
    );
  }
  if (!state) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#0B0F14] px-4 text-center text-white">
        <p className="text-sm text-red-200">{loadError || 'Ce site est introuvable ou utilise un ancien format.'}</p>
        <Link href="/studio" className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-zinc-950">Retour au Studio</Link>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0B0F14] text-white">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-zinc-950/90 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <Link href="/studio" className="rounded-lg p-2 text-zinc-400 hover:bg-white/10 hover:text-white" title="Tous mes sites"><ArrowLeft size={16} /></Link>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="max-w-[200px] truncate text-sm font-bold text-white sm:max-w-xs">{state.draft.brand.name}</h1>
              <span className="hidden rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 sm:inline">En ligne · v{state.publishedVersion}</span>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-zinc-500">
              {state.hasUnpublishedChanges ? <span className="text-amber-300">● Modifications non publiées</span> : <span>Aucune modification en attente</span>}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <a href={state.urls.slugUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/10">
            Voir le site <ExternalLink size={12} />
          </a>
          <button
            type="button"
            disabled={publishing}
            onClick={() => void handlePublish()}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition disabled:opacity-60 ${state.hasUnpublishedChanges ? 'bg-emerald-500 text-zinc-950 shadow-lg shadow-emerald-500/20 hover:bg-emerald-400' : 'bg-white/10 text-white hover:bg-white/15'}`}
          >
            {publishing && <Loader2 size={13} className="animate-spin" />}
            {state.hasUnpublishedChanges ? 'Publier les modifications' : 'Publier'}
          </button>
        </div>
      </header>

      {upgradeBanner && (
        <div className="flex items-center justify-between gap-3 border-b border-amber-500/20 bg-amber-500/10 px-4 py-2 text-xs text-amber-100">
          <span>{upgradeBanner}</span>
          <div className="flex items-center gap-3">
            <Link href="/pricing" className="rounded-lg bg-amber-400 px-3 py-1 font-bold text-zinc-950">Payer par Mobile Money</Link>
            <button type="button" onClick={() => setUpgradeBanner(null)} className="text-amber-200">✕</button>
          </div>
        </div>
      )}
      {toast && (
        <div className="flex items-center justify-between border-b border-emerald-500/20 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-100">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast(null)}>✕</button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside className="flex max-h-[46vh] w-full shrink-0 flex-col border-b border-white/10 bg-zinc-950/60 md:max-h-none md:w-[420px] md:border-b-0 md:border-r xl:w-[460px]">
          <div className="grid shrink-0 grid-cols-3 gap-1 border-b border-white/10 px-2 py-2">
            {TABS.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-2 text-[11px] font-semibold transition ${tab === t.id ? 'bg-emerald-500 text-zinc-950' : 'text-zinc-400 hover:bg-white/5 hover:text-white'}`}
                >
                  <Icon size={13} /> {t.label}
                </button>
              );
            })}
          </div>

          <div className={`min-h-0 flex-1 flex-col ${tab === 'chat' ? 'flex overflow-hidden' : 'block overflow-y-auto'}`}>
            {tab === 'chat' && (
              <div className="flex h-full flex-col">
                <div className="flex-1 space-y-3 overflow-y-auto p-4">
                  {chatMessages.map((m, i) => (
                    <div key={i} className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${m.role === 'user' ? 'ml-auto bg-emerald-500 text-zinc-950 font-medium' : m.error ? 'bg-red-500/10 text-red-200 border border-red-500/20' : 'bg-white/[0.06] text-zinc-200'}`}>
                      {m.text}
                    </div>
                  ))}
                  {chatBusy && (
                    <div className="flex items-center gap-2 text-xs text-zinc-400">
                      <Loader2 size={14} className="animate-spin text-emerald-400" /> L’IA modifie votre brouillon…
                    </div>
                  )}
                  {chatMessages.length <= 2 && (
                    <div className="space-y-1.5 pt-2">
                      <p className="text-[11px] font-semibold text-zinc-500">Suggestions rapides :</p>
                      {SUGGESTIONS.map((s, i) => (
                        <button key={i} type="button" onClick={() => setChatInput(s)} className="block w-full rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2 text-left text-[11px] text-zinc-300 hover:border-emerald-400/40 hover:text-white">{s}</button>
                      ))}
                    </div>
                  )}
                </div>
                <form onSubmit={(e) => { e.preventDefault(); void handleChat(chatInput); }} className="border-t border-white/10 bg-zinc-950 p-3">
                  <textarea
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    rows={2}
                    placeholder="Ex. Ajoute un article « Beurre de karité 250g » à 3 500 FCFA et change le numéro en…"
                    className="w-full resize-none rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-white outline-none focus:border-emerald-400/50"
                  />
                  <div className="mt-2 flex items-center justify-between">
                    <span className="text-[10px] text-zinc-500">Astuce : ajoutez « et publie » pour mettre en ligne directement</span>
                    <button type="submit" disabled={chatBusy || chatInput.trim().length < 2} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40">
                      <Send size={13} /> Envoyer
                    </button>
                  </div>
                </form>
              </div>
            )}
            {tab === 'content' && (
              <ContentPanel projectId={projectId} draft={state.draft} palettes={state.palettes} onDraftUpdated={applyDraft} />
            )}
            {tab === 'payments' && (
              <PaymentsPanel projectId={projectId} onIntegrationSaved={() => void reloadState()} />
            )}
            {tab === 'orders' && (
              <OrdersPanel projectId={projectId} />
            )}
            {tab === 'domains' && (
              <DomainsPanel
                projectId={projectId}
                currentSlug={state.project.site_slug}
                publicUrl={state.urls.slugUrl}
                onSlugUpdated={(_slug, url) => {
                  void reloadState();
                  setToast(`Nouvelle adresse en ligne : ${url}`);
                }}
              />
            )}
            {tab === 'versions' && (
              <VersionsPanel
                projectId={projectId}
                state={state}
                onRolledBack={(bp, publishedVersion) => {
                  setState((prev) => prev ? { ...prev, draft: bp, published: bp, publishedVersion, hasUnpublishedChanges: false } : prev);
                  setPreviewNonce((n) => n + 1);
                  void reloadState();
                }}
              />
            )}
          </div>
        </aside>

        <section className="flex min-h-0 flex-1 flex-col bg-zinc-900/40">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-zinc-500">Aperçu du brouillon :</span>
              <select value={previewPath} onChange={(e) => setPreviewPath(e.target.value)} className="rounded-lg border border-white/10 bg-zinc-900 px-2.5 py-1.5 text-xs text-white outline-none">
                {pageOptions.map((p) => <option key={p.path} value={p.path}>{p.label} ({p.path})</option>)}
              </select>
              <button type="button" onClick={() => setPreviewNonce((n) => n + 1)} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white" title="Rafraîchir l’aperçu"><RefreshCw size={14} /></button>
            </div>
            <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-zinc-900 p-1">
              <button type="button" onClick={() => setDevice('desktop')} className={`rounded-lg px-2.5 py-1 text-xs ${device === 'desktop' ? 'bg-white/10 text-white' : 'text-zinc-500'}`} title="Aperçu ordinateur"><Monitor size={14} /></button>
              <button type="button" onClick={() => setDevice('mobile')} className={`rounded-lg px-2.5 py-1 text-xs ${device === 'mobile' ? 'bg-white/10 text-white' : 'text-zinc-500'}`} title="Aperçu mobile (Burkina Faso)"><Smartphone size={14} /></button>
            </div>
          </div>
          <div className={`min-h-0 flex-1 overflow-auto p-0 transition-all sm:p-4 ${device === 'mobile' ? 'flex justify-center bg-zinc-950/60' : ''}`}>
            <div className={device === 'mobile' ? 'h-full max-h-full w-[390px] max-w-full overflow-hidden rounded-[26px] border-[8px] border-zinc-800 bg-white shadow-2xl' : 'h-full w-full overflow-hidden rounded-2xl border border-white/10 bg-white shadow-2xl'}>
              {previewHtml ? (
                <iframe
                  key={`${previewPath}-${previewNonce}`}
                  title="Aperçu du site"
                  srcDoc={previewHtml}
                  className="h-full w-full border-0 bg-white"
                />
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-zinc-400"><Package className="mr-2 animate-pulse" size={18} /> Préparation de l’aperçu…</div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
