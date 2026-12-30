'use client';

import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Loader2, MessageCircle, PackageCheck, RefreshCw, ShoppingBag } from 'lucide-react';
import {
  SiteOrderRow,
  SiteSubmissionRow,
  getMerchantOrders,
  getMerchantSubmissions,
  simulateSandboxOrder,
  updateMerchantOrder,
  updateMerchantSubmission,
} from '@/lib/api/studio';

function formatXof(n: number): string {
  return `${Math.round(n || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} FCFA`;
}

const FULFILLMENT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'pending', label: 'En attente' },
  { value: 'confirmed', label: 'Confirmée' },
  { value: 'preparing', label: 'En préparation' },
  { value: 'ready', label: 'Prête' },
  { value: 'delivering', label: 'En livraison' },
  { value: 'delivered', label: 'Livrée' },
  { value: 'cancelled', label: 'Annulée' },
];

function paymentBadge(status: string) {
  const map: Record<string, { label: string; cls: string }> = {
    paid: { label: 'Payée ✓', cls: 'bg-emerald-500/20 text-emerald-300' },
    cod_due: { label: 'À payer à la livraison', cls: 'bg-sky-500/20 text-sky-200' },
    pending: { label: 'En attente paiement', cls: 'bg-amber-500/20 text-amber-200' },
    failed: { label: 'Échec paiement', cls: 'bg-red-500/20 text-red-200' },
    cancelled: { label: 'Annulée', cls: 'bg-zinc-500/20 text-zinc-300' },
    amount_mismatch: { label: 'Montant à vérifier', cls: 'bg-orange-500/20 text-orange-200' },
  };
  const m = map[status] ?? { label: status, cls: 'bg-zinc-500/20 text-zinc-200' };
  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${m.cls}`}>{m.label}</span>;
}

export default function OrdersPanel({ projectId }: { projectId: string }) {
  const [subTab, setSubTab] = useState<'orders' | 'requests'>('orders');
  const [orders, setOrders] = useState<SiteOrderRow[]>([]);
  const [stats, setStats] = useState({ paidCount: 0, paidRevenueXof: 0, todayRevenueXof: 0 });
  const [requests, setRequests] = useState<SiteSubmissionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>('all');
  const [manualRefs, setManualRefs] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    const [o, r] = await Promise.all([getMerchantOrders(projectId), getMerchantSubmissions(projectId)]);
    if (o.ok) {
      setOrders(o.data.orders);
      setStats(o.data.stats);
    }
    if (r.ok) setRequests(r.data);
    setLoading(false);
  }, [projectId]);

  useEffect(() => { void loadAll(); }, [loadAll]);

  const changeFulfillment = async (orderId: string, fulfillmentStatus: string) => {
    setBusyId(orderId);
    await updateMerchantOrder(projectId, orderId, { fulfillmentStatus });
    await loadAll();
    setBusyId(null);
  };

  const markPaid = async (orderId: string) => {
    setBusyId(orderId);
    const res = await updateMerchantOrder(projectId, orderId, { markPaid: true, manualPaymentReference: manualRefs[orderId] || '' });
    setBusyId(null);
    if (!res.ok) setMsg(res.error);
    else { setMsg('Commande marquée comme payée.'); await loadAll(); }
  };

  const simulate = async (orderId: string) => {
    setBusyId(orderId);
    const res = await simulateSandboxOrder(projectId, orderId);
    setBusyId(null);
    if (!res.ok) setMsg(res.error);
    else { setMsg('Paiement de test (sandbox) confirmé.'); await loadAll(); }
  };

  const filteredOrders = orders.filter((o) => {
    if (filter === 'all') return true;
    if (filter === 'paid') return o.payment_status === 'paid';
    if (filter === 'pending') return o.payment_status === 'pending' || o.payment_status === 'cod_due';
    return o.fulfillment_status === filter;
  });

  return (
    <div className="space-y-3 p-4 text-xs text-zinc-300">
      <div className="flex items-center justify-between">
        <div className="flex gap-1 rounded-xl bg-white/5 p-1 font-semibold">
          <button type="button" onClick={() => setSubTab('orders')} className={`rounded-lg px-3 py-1.5 ${subTab === 'orders' ? 'bg-emerald-500 text-zinc-950' : 'text-zinc-300'}`}>Commandes ({orders.length})</button>
          <button type="button" onClick={() => setSubTab('requests')} className={`rounded-lg px-3 py-1.5 ${subTab === 'requests' ? 'bg-emerald-500 text-zinc-950' : 'text-zinc-300'}`}>Demandes & RDV ({requests.length})</button>
        </div>
        <button type="button" onClick={() => void loadAll()} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white" title="Actualiser"><RefreshCw size={14} /></button>
      </div>

      {msg && <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200">{msg}</div>}

      {loading ? (
        <div className="flex items-center justify-center p-10 text-zinc-400"><Loader2 size={18} className="mr-2 animate-spin text-emerald-400" /> Chargement…</div>
      ) : subTab === 'orders' ? (
        <>
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5"><span className="block text-[10px] text-zinc-400">CA encaissé</span><strong className="text-sm text-emerald-300">{formatXof(stats.paidRevenueXof)}</strong></div>
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5"><span className="block text-[10px] text-zinc-400">Payées</span><strong className="text-sm text-white">{stats.paidCount}</strong></div>
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5"><span className="block text-[10px] text-zinc-400">Aujourd’hui</span><strong className="text-xs text-white">{formatXof(stats.todayRevenueXof)}</strong></div>
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {[['all', 'Toutes'], ['paid', 'Payées'], ['pending', 'À suivre'], ['delivered', 'Livrées']].map(([val, label]) => (
              <button key={val} type="button" onClick={() => setFilter(val)} className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${filter === val ? 'bg-white/15 text-white' : 'text-zinc-400 hover:text-white'}`}>{label}</button>
            ))}
          </div>
          {filteredOrders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 p-8 text-center text-zinc-400">
              <ShoppingBag className="mx-auto mb-2 text-zinc-600" size={26} />
              Aucune commande pour le moment. Partagez l’adresse de votre boutique ou passez une commande test depuis l’aperçu !
            </div>
          ) : (
            <div className="space-y-2">
              {filteredOrders.map((o) => (
                <details key={o.id} className="group rounded-xl border border-white/10 bg-white/[0.03] p-3">
                  <summary className="flex cursor-pointer list-none items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <strong className="text-white">{o.customer_name}</strong>
                        {paymentBadge(o.payment_status)}
                        {o.is_sandbox && <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-200">TEST</span>}
                      </div>
                      <p className="mt-0.5 text-[11px] text-zinc-400">
                        {(Array.isArray(o.items) ? o.items : []).map((it) => `${it.quantity || 1}x ${it.title || 'Article'}`).join(', ').slice(0, 70)}
                      </p>
                      <p className="mt-0.5 font-mono text-[10px] text-zinc-500">{o.reference}</p>
                    </div>
                    <div className="text-right">
                      <strong className="block whitespace-nowrap text-white">{formatXof(o.amount_xof)}</strong>
                      <span className="text-[10px] text-zinc-500">{new Date(o.created_at).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                  </summary>
                  <div className="mt-3 space-y-2 border-t border-white/10 pt-3 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>Tél : <a href={`tel:${o.customer_phone}`} className="font-semibold text-emerald-300 underline">{o.customer_phone_display || o.customer_phone}</a></span>
                      <span>{o.delivery_mode === 'pickup' ? 'Retrait sur place' : o.delivery_zone || 'Livraison'}</span>
                    </div>
                    {o.delivery_address && <p className="text-zinc-400">Adresse : {o.delivery_address}</p>}
                    {o.notes && <p className="text-zinc-400">Note client : {o.notes}</p>}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <label className="text-zinc-400">État :</label>
                      <select value={o.fulfillment_status} disabled={busyId === o.id} onChange={(e) => void changeFulfillment(o.id, e.target.value)} className="rounded-lg border border-white/10 bg-zinc-900 px-2 py-1 text-[11px] text-white">
                        {FULFILLMENT_OPTIONS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                      </select>
                      <a
                        href={`https://wa.me/${o.customer_phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Bonjour ${o.customer_name}, concernant votre commande ${o.reference} (${formatXof(o.amount_xof)}) : `)}`}
                        target="_blank" rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-[#25D366]/15 px-2 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-[#25D366]/25"
                      >
                        <MessageCircle size={11} /> WhatsApp
                      </a>
                      {o.payment_status !== 'paid' && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 w-full">
                          <input value={manualRefs[o.id] || ''} onChange={(e) => setManualRefs((m) => ({ ...m, [o.id]: e.target.value }))} placeholder="Réf. MoMo reçue (optionnel)" className="min-w-[140px] flex-1 rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-[11px] text-white" />
                          <button type="button" disabled={busyId === o.id} onClick={() => void markPaid(o.id)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-bold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50">
                            <PackageCheck size={12} /> Marquer payé
                          </button>
                        </div>
                      )}
                      {o.is_sandbox && o.payment_status === 'pending' && (
                        <button type="button" disabled={busyId === o.id} onClick={() => void simulate(o.id)} className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/20">
                          Simuler paiement test (sandbox)
                        </button>
                      )}
                    </div>
                  </div>
                </details>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="space-y-2">
          {requests.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 p-8 text-center text-zinc-400">Aucune demande de rendez-vous ou message reçu pour le moment.</div>
          ) : requests.map((r) => (
            <div key={r.id} className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">{r.type === 'booking' ? 'RENDEZ-VOUS' : 'MESSAGE'}</span>
                  <strong className="text-white">{r.name}</strong>
                </div>
                <select value={r.status} onChange={async (e) => { await updateMerchantSubmission(projectId, r.id, e.target.value); await loadAll(); }} className="rounded-lg border border-white/10 bg-zinc-900 px-2 py-1 text-[11px] text-white">
                  <option value="new">Nouvelle</option>
                  <option value="contacted">Contactée</option>
                  <option value="confirmed">Confirmée</option>
                  <option value="completed">Terminée</option>
                  <option value="cancelled">Annulée</option>
                </select>
              </div>
              <p className="mt-1.5 text-zinc-300">
                {r.service && <span className="font-semibold">{r.service} · </span>}
                {r.preferred_date && <span>{r.preferred_date} {r.preferred_time || ''} · </span>}
                <a href={`tel:${r.phone}`} className="text-emerald-300 underline">{r.phone}</a>
              </p>
              {r.message && <p className="mt-1 text-[11px] text-zinc-400">« {r.message} »</p>}
              <div className="mt-2 flex items-center justify-between text-[10px] text-zinc-500">
                <span>{r.reference}</span>
                <a href={`https://wa.me/${r.phone.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-emerald-300 hover:underline">Répondre sur WhatsApp <ExternalLink size={10} /></a>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
