'use client';

import { useState } from 'react';
import { History, Loader2, RotateCcw } from 'lucide-react';
import { StudioState, rollbackStudioSite } from '@/lib/api/studio';

export default function VersionsPanel({
  projectId,
  state,
  onRolledBack,
}: {
  projectId: string;
  state: StudioState;
  onRolledBack: (blueprint: StudioState['draft'], publishedVersion: number) => void;
}) {
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const rollback = async (version: number) => {
    setBusy(version);
    const res = await rollbackStudioSite(projectId, version);
    setBusy(null);
    if (!res.ok) { setMsg(res.error); return; }
    setMsg(res.data.message);
    onRolledBack(res.data.blueprint, res.data.publishedVersion);
  };

  return (
    <div className="space-y-4 p-4 text-xs text-zinc-300">
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h3 className="flex items-center gap-2 font-semibold text-white"><History size={15} className="text-emerald-400" /> Historique des publications</h3>
        <p className="mt-2 leading-relaxed text-zinc-400">
          Chaque clic sur « Publier » crée une nouvelle version figée et met à jour votre site en ligne instantanément, sans coupure. Le brouillon reste modifiable sans toucher au site en ligne.
        </p>
        <div className="mt-3 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-3 py-2.5">
          <strong className="text-emerald-200">Version en ligne actuelle : v{state.publishedVersion}</strong>
          {state.publishedAt && <span className="block text-[10px] text-emerald-100/70">Publiée le {new Date(state.publishedAt).toLocaleString('fr-FR')}</span>}
        </div>
      </div>
      {msg && <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-3 py-2">{msg}</div>}
      <div className="space-y-2">
        {state.history.length === 0 ? (
          <p className="rounded-xl border border-dashed border-white/10 p-5 text-center text-zinc-500">Les versions précédentes apparaîtront ici dès votre prochaine publication.</p>
        ) : (
          state.history.map((h, idx) => (
            <div key={`${h.version}-${idx}`} className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
              <div>
                <strong className="text-white">Version v{h.version}</strong>
                {h.publishedAt && <span className="block text-[10px] text-zinc-500">Publiée le {new Date(h.publishedAt).toLocaleString('fr-FR')}</span>}
              </div>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void rollback(Number(h.version))}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 font-semibold text-zinc-200 hover:border-emerald-400/40 hover:text-emerald-200 disabled:opacity-50"
              >
                {busy === h.version ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />}
                Restaurer
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
