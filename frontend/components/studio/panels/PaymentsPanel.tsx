'use client';

import { useEffect, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { CheckCircle2, Copy, ExternalLink, Loader2, ShieldCheck, Smartphone, TestTube2 } from 'lucide-react';
import {
  IntegrationConfig,
  getPaymentIntegration,
  savePaymentIntegration,
  verifyPaymentIntegration,
} from '@/lib/api/studio';

export default function PaymentsPanel({ projectId, onIntegrationSaved }: { projectId: string; onIntegrationSaved?: () => void }) {
  const [integration, setIntegration] = useState<IntegrationConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [verifyWarnings, setVerifyWarnings] = useState<string[]>([]);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [groupId, setGroupId] = useState('');
  const [ypProjectId, setYpProjectId] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [environment, setEnvironment] = useState<'sandbox' | 'production'>('sandbox');
  const [confirmLive, setConfirmLive] = useState(false);
  const [enabledMethods, setEnabledMethods] = useState<string[]>(['orange_money', 'moov_money', 'wave', 'telecel_money', 'coris_money']);
  const [allowCod, setAllowCod] = useState(true);
  const [allowWhatsapp, setAllowWhatsapp] = useState(true);
  const [whatsappNumber, setWhatsappNumber] = useState('');

  const applyToForm = (cfg: IntegrationConfig) => {
    setIntegration(cfg);
    setGroupId(cfg.yengapayGroupId);
    setYpProjectId(cfg.yengapayProjectId);
    setEnvironment(cfg.environment);
    setEnabledMethods(cfg.enabledMethods);
    setAllowCod(cfg.allowCod);
    setAllowWhatsapp(cfg.allowWhatsapp);
    setWhatsappNumber(cfg.whatsappNumber || '');
    setApiKey('');
    setWebhookSecret('');
  };

  useEffect(() => {
    let cancelled = false;
    void getPaymentIntegration(projectId).then((res) => {
      if (cancelled) return;
      if (res.ok) applyToForm(res.data);
      else setError(res.error);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [projectId]);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    const payload: Record<string, unknown> = {
      yengapayGroupId: groupId,
      yengapayProjectId: ypProjectId,
      environment,
      enabledMethods,
      allowCod,
      allowWhatsapp,
      whatsappNumber,
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      ...(webhookSecret.trim() ? { webhookSecret: webhookSecret.trim() } : {}),
      ...(environment === 'production' ? { confirmLive } : {}),
    };
    const res = await savePaymentIntegration(projectId, payload);
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    applyToForm(res.data);
    setConfirmLive(false);
    setNotice('Paramètres YengaPay enregistrés de façon chiffrée. Votre site utilise ces réglages immédiatement au checkout.');
    onIntegrationSaved?.();
  };

  const handleVerify = async () => {
    setVerifying(true);
    setError(null);
    setVerifyWarnings([]);
    const res = await verifyPaymentIntegration(projectId);
    setVerifying(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    if (res.data.integration) applyToForm(res.data.integration);
    if (res.data.ok) {
      setNotice(res.data.message || 'Connexion réussie !');
      setVerifyWarnings(res.data.warnings || []);
      onIntegrationSaved?.();
    } else {
      setError(res.data.error || 'La vérification YengaPay a échoué.');
    }
  };

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      setError('Copie impossible — sélectionnez l’URL manuellement.');
    }
  };

  if (loading) {
    return <div className="flex items-center justify-center p-10 text-xs text-zinc-400"><Loader2 size={18} className="mr-2 animate-spin text-emerald-400" /> Chargement de la configuration…</div>;
  }

  return (
    <div className="space-y-4 p-4 text-xs text-zinc-300">
      <div className={`rounded-2xl border p-4 ${integration?.configured ? 'border-emerald-500/30 bg-emerald-500/[0.07]' : 'border-white/10 bg-white/[0.03]'}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-white">
            <Smartphone size={17} className="text-emerald-400" />
            Paiements Mobile Money (YengaPay)
          </div>
          <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${integration?.configured ? 'bg-emerald-500/20 text-emerald-300' : 'bg-zinc-700/50 text-zinc-400'}`}>
            {integration?.configured ? 'Connecté' : 'Non connecté'}
          </span>
        </div>
        <p className="mt-2 leading-relaxed text-zinc-400">
          Vos clients paient Orange Money, Moov Money, Wave, Telecel Money… sur la page sécurisée YengaPay. <strong className="text-zinc-200">Les fonds arrivent directement sur VOTRE projet YengaPay</strong> — AI-Website ne touche jamais votre argent.
        </p>
        {integration?.lastVerifyMessage && (
          <div className="mt-3 rounded-xl border border-white/10 bg-black/20 p-2.5 text-[11px] text-zinc-300">{integration.lastVerifyMessage}</div>
        )}
      </div>

      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-200">{error}</div>}
      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-200">
          <div className="flex items-center gap-2 font-semibold"><CheckCircle2 size={14} /> {notice}</div>
        </div>
      )}
      {verifyWarnings.length > 0 && (
        <div className="space-y-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-100">
          {verifyWarnings.map((w, i) => <p key={i}>• {w}</p>)}
        </div>
      )}

      <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h3 className="font-semibold text-white">Identifiants de votre projet YengaPay</h3>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-zinc-400">ID Groupe (organisation)
            <input value={groupId} onChange={(e) => setGroupId(e.target.value)} placeholder="Ex. 1856655" className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-white outline-none focus:border-emerald-400/60" />
          </label>
          <label className="block text-zinc-400">ID Projet YengaPay
            <input value={ypProjectId} onChange={(e) => setYpProjectId(e.target.value)} placeholder="Ex. 15656" className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-white outline-none focus:border-emerald-400/60" />
          </label>
        </div>
        <label className="block text-zinc-400">Clé API serveur (header x-api-key)
          <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={integration?.hasApiKey ? `Enregistrée (${integration.apiKeyMasked}) — laisser vide pour garder` : 'Collez votre clé API YengaPay'} className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-white outline-none focus:border-emerald-400/60" />
        </label>
        <label className="block text-zinc-400">Secret Webhook (vérification HMAC X-Webhook-Hash)
          <input type="password" value={webhookSecret} onChange={(e) => setWebhookSecret(e.target.value)} placeholder={integration?.hasWebhookSecret ? 'Secret déjà configuré — laisser vide pour garder' : 'Collez le secret webhook de votre projet YengaPay'} className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-white outline-none focus:border-emerald-400/60" />
        </label>
        <label className="block text-zinc-400">Numéro WhatsApp du vendeur (pour les commandes / réclamations)
          <input value={whatsappNumber} onChange={(e) => setWhatsappNumber(e.target.value)} placeholder="+226 70 00 00 00" className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-white outline-none" />
        </label>

        <div className="pt-1">
          <p className="mb-2 font-semibold text-zinc-300">Environnement</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => { setEnvironment('sandbox'); setConfirmLive(false); }} className={`rounded-xl border px-3 py-2.5 font-semibold transition ${environment === 'sandbox' ? 'border-amber-400/60 bg-amber-500/15 text-amber-200' : 'border-white/10 text-zinc-400 hover:text-white'}`}>
              Mode test (Sandbox)
            </button>
            <button type="button" onClick={() => setEnvironment('production')} className={`rounded-xl border px-3 py-2.5 font-semibold transition ${environment === 'production' ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200' : 'border-white/10 text-zinc-400 hover:text-white'}`}>
              Mode réel (FCFA réel)
            </button>
          </div>
        </div>

        {environment === 'production' && (
          <div className="space-y-2 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] p-3 text-[11px] text-emerald-100">
            {!integration?.canUseLive && (
              <div className="mb-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-amber-100">
                L’encaissement réel Mobile Money sur votre site est inclus dès le forfait Essentiel (5 000 FCFA / 30 jours).{' '}
                <Link href="/pricing" className="font-bold underline">Voir les forfaits Mobile Money →</Link>
              </div>
            )}
            <label className="flex items-start gap-2 cursor-pointer">
              <input type="checkbox" checked={confirmLive} onChange={(e) => setConfirmLive(e.target.checked)} className="mt-0.5 accent-emerald-500" />
              <span>Je confirme utiliser une <strong>clé de production</strong> YengaPay : les clients seront débités en argent réel.</span>
            </label>
          </div>
        )}

        <div>
          <p className="mb-2 font-semibold text-zinc-300">Opérateurs affichés sur votre boutique</p>
          <div className="flex flex-wrap gap-1.5">
            {(integration?.availableMethods || []).map((m) => {
              const active = enabledMethods.includes(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setEnabledMethods((prev) => active ? prev.filter((x) => x !== m.id) : [...prev, m.id])}
                  style={active ? { backgroundColor: m.color, color: m.textColor } : undefined}
                  className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition ${active ? 'opacity-100' : 'bg-white/5 text-zinc-400 hover:text-white'}`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-[11px] text-zinc-500">Le choix final des opérateurs actifs se fait aussi dans votre console YengaPay (la page de paiement YengaPay affiche les opérateurs activés sur votre compte).</p>
        </div>

        <div className="flex flex-wrap gap-4 pt-1 text-zinc-300">
          <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={allowCod} onChange={(e) => setAllowCod(e.target.checked)} className="accent-emerald-500" /> Paiement à la livraison</label>
          <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={allowWhatsapp} onChange={(e) => setAllowWhatsapp(e.target.checked)} className="accent-emerald-500" /> Commande WhatsApp</label>
        </div>

        <div className="flex gap-2 pt-2">
          <button type="button" disabled={saving} onClick={() => void handleSave()} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2.5 font-bold text-zinc-950 hover:bg-emerald-400 disabled:opacity-60">
            {saving && <Loader2 size={14} className="animate-spin" />} Enregistrer les identifiants
          </button>
          <button type="button" disabled={verifying || !integration?.configured} onClick={() => void handleVerify()} title={!integration?.configured ? 'Enregistrez d’abord vos identifiants' : 'Crée une intention de test de 100 FCFA pour valider vos clés'} className="flex items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-40">
            {verifying ? <Loader2 size={14} className="animate-spin" /> : <TestTube2 size={14} />} Tester la connexion
          </button>
        </div>
      </section>

      {integration && (
        <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 font-semibold text-white"><ShieldCheck size={15} className="text-emerald-400" /> Webhook & redirection dans YengaPay</h3>
            <a href={integration.consoleUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300 hover:underline">
              Console YengaPay <ExternalLink size={11} />
            </a>
          </div>
          <p className="text-[11px] text-zinc-400">Pour que les paiements confirment vos commandes et que le client revienne automatiquement au site après paiement, renseignez ces deux URLs dans votre projet YengaPay (les mêmes URLs fonctionnent pour tous vos sites hébergés ici) :</p>
          <div className="space-y-2">
            <div>
              <span className="mb-1 block text-[11px] font-semibold text-zinc-300">URL Webhook (notifications de paiement)</span>
              <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-black/30 p-1.5">
                <code className="min-w-0 flex-1 break-all px-1.5 text-[10.5px] text-emerald-200">{integration.webhookUrl}</code>
                <button type="button" onClick={() => void copyText('wh', integration.webhookUrl)} className="shrink-0 rounded-lg bg-white/10 px-2 py-1 text-[10px] hover:bg-white/20">
                  {copiedField === 'wh' ? 'Copié ✓' : <Copy size={12} />}
                </button>
              </div>
            </div>
            <div>
              <span className="mb-1 block text-[11px] font-semibold text-zinc-300">URL de redirection (après paiement)</span>
              <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-black/30 p-1.5">
                <code className="min-w-0 flex-1 break-all px-1.5 text-[10.5px] text-emerald-200">{integration.returnUrl}</code>
                <button type="button" onClick={() => void copyText('ret', integration.returnUrl)} className="shrink-0 rounded-lg bg-white/10 px-2 py-1 text-[10px] hover:bg-white/20">
                  {copiedField === 'ret' ? 'Copié ✓' : <Copy size={12} />}
                </button>
              </div>
            </div>
          </div>
          <ol className="space-y-1.5 pt-1 text-[11px] leading-relaxed text-zinc-400">
            {integration.setupSteps.map((step, i) => <li key={i}><strong className="text-zinc-200">{i + 1}.</strong> {step}</li>)}
          </ol>
        </section>
      )}
    </div>
  );
}
