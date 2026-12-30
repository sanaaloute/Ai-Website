'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import { CheckCircle2, Loader2, ShieldAlert, XCircle } from 'lucide-react';
import { getPaymentStatus } from '@/lib/api/studio';
import { syncCheckoutSession } from '@/lib/api/client';

interface StatusData {
  reference?: string;
  status: string;
  plan: string | null;
  amount: number;
  currency: string;
  isSandbox: boolean | null;
  currentPlan: string;
  subscribed: boolean;
}

const PLAN_NAMES: Record<string, string> = { basic: 'Essentiel', standard: 'Entreprise', pro: 'Business' };

function fmtXof(n: number) {
  return `${Math.round(n || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} FCFA`;
}

function CheckoutReturnInner() {
  const searchParams = useSearchParams();
  const [data, setData] = useState<StatusData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const run = async () => {
      let reference = searchParams.get('reference') || '';
      if (!reference) {
        try {
          reference =
            window.localStorage.getItem('aiw_last_sub_payment') ||
            window.sessionStorage.getItem('aiw_last_sub_payment') ||
            '';
        } catch {
          reference = '';
        }
      }
      if (!reference) {
        // Fallback: server reconciles the user's most recent pending payment with YengaPay.
        const sync = await syncCheckoutSession({});
        if (sync.ok && sync.data.reference) reference = sync.data.reference;
        else if (sync.ok && sync.data.status === 'none') {
          if (!cancelled) setError('Aucun paiement en attente trouvé. Retournez aux tarifs pour souscrire un forfait.');
          return;
        }
      }
      if (!reference) {
        if (!cancelled) {
          setError('Impossible de retrouver la référence de votre paiement. Connectez-vous et consultez votre profil, ou contactez le support.');
        }
        return;
      }

      const poll = async (count: number) => {
        const res = await getPaymentStatus(reference);
        if (cancelled) return;
        if (!res.ok) {
          if (res.status === 401) {
            setError('Votre session a expiré. Reconnectez-vous pour vérifier votre paiement.');
          } else {
            setError(res.error);
          }
          return;
        }
        setData(res.data as StatusData);
        setTries(count);
        if (res.data.status === 'pending' && count < 30) {
          timer = setTimeout(() => void poll(count + 1), 3000);
        }
      };
      await poll(1);
    };

    void run();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [searchParams]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0B0F14] px-4 py-12 text-white">
      <div className="w-full max-w-md rounded-3xl border border-white/10 bg-zinc-900/80 p-8 text-center shadow-2xl">
        {error && (
          <>
            <ShieldAlert className="mx-auto mb-4 text-amber-300" size={44} />
            <h1 className="mb-3 text-xl font-bold">Vérification du paiement</h1>
            <p className="mb-6 text-sm text-zinc-400">{error}</p>
            <div className="flex flex-col gap-2">
              <Link href="/profile" className="rounded-xl bg-emerald-500 py-3 text-xs font-bold text-zinc-950">Voir mon profil</Link>
              <Link href="/studio" className="rounded-xl border border-white/10 py-3 text-xs font-semibold text-zinc-300">Aller au Studio</Link>
            </div>
          </>
        )}

        {!error && (!data || data.status === 'pending') && (
          <>
            <Loader2 className="mx-auto mb-4 animate-spin text-emerald-400" size={44} />
            <h1 className="mb-2 text-xl font-bold">Confirmation Mobile Money…</h1>
            <p className="mb-4 text-sm text-zinc-400">
              Nous confirmons votre paiement auprès de YengaPay. Si vous avez validé avec votre code sur votre téléphone, cela prend quelques secondes.
            </p>
            {data && <p className="text-xs text-zinc-500">Référence : <code className="text-emerald-200">{data.reference}</code> · {fmtXof(data.amount)}</p>}
            {tries >= 25 && <p className="mt-4 text-xs text-amber-200">La confirmation prend plus de temps que prévu. Ne payez pas une seconde fois — vérifiez votre téléphone ou revenez dans quelques minutes.</p>}
          </>
        )}

        {data && data.status === 'paid' && (
          <>
            <CheckCircle2 className="mx-auto mb-4 text-emerald-400" size={48} />
            <h1 className="mb-2 text-2xl font-bold">Paiement confirmé !</h1>
            {data.isSandbox && (
              <span className="mb-3 inline-block rounded-full bg-amber-500/20 px-3 py-1 text-[11px] font-bold text-amber-200">MODE TEST (SANDBOX) — AUCUN ARGENT RÉEL</span>
            )}
            <p className="mb-5 text-sm text-zinc-300">
              Votre forfait <strong className="text-emerald-300">{PLAN_NAMES[data.plan || ''] || data.plan || 'souscrit'}</strong> est activé ({fmtXof(data.amount)}).
            </p>
            <div className="space-y-2">
              <Link href="/studio" className="block rounded-xl bg-emerald-500 py-3 text-sm font-bold text-zinc-950 hover:bg-emerald-400">Créer mon site dans le Studio →</Link>
              <Link href="/" className="block rounded-xl border border-white/10 py-3 text-xs font-semibold text-zinc-300 hover:text-white">Retour à l’accueil</Link>
            </div>
          </>
        )}

        {data && ['failed', 'cancelled', 'amount_mismatch'].includes(data.status) && (
          <>
            <XCircle className="mx-auto mb-4 text-red-400" size={48} />
            <h1 className="mb-2 text-xl font-bold">
              {data.status === 'cancelled' ? 'Paiement annulé' : data.status === 'amount_mismatch' ? 'Montant à vérifier' : 'Paiement non abouti'}
            </h1>
            <p className="mb-6 text-sm text-zinc-400">
              Aucun forfait n’a été activé. Si un montant a été débité sur votre téléphone sans confirmation, contactez le support avec votre référence avant de réessayer.
            </p>
            <Link href="/pricing" className="block rounded-xl bg-emerald-500 py-3 text-xs font-bold text-zinc-950">Retour aux forfaits Mobile Money</Link>
          </>
        )}
      </div>
    </div>
  );
}

export default function CheckoutReturnPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#0B0F14]" />}>
      <CheckoutReturnInner />
    </Suspense>
  );
}
