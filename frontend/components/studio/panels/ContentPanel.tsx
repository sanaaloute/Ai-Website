'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Plus, Save, Trash2, Upload, X } from 'lucide-react';
import {
  SiteBlueprint,
  PaletteOption,
  PaletteColors,
  DeliveryZone,
  patchStudioContent,
  uploadSiteAsset,
} from '@/lib/api/studio';

interface ItemRow {
  id: string;
  name: string;
  priceXof: number;
  description: string;
  imageUrl?: string;
  kind: 'product' | 'service' | 'package';
}

function extractUniqueItems(bp: SiteBlueprint): ItemRow[] {
  const map = new Map<string, ItemRow>();
  for (const page of bp.pages) {
    for (const sec of page.sections) {
      if (sec.type === 'products') {
        for (const it of sec.items) if (!map.has(it.id)) map.set(it.id, { id: it.id, name: it.name, priceXof: it.priceXof, description: it.description ?? '', imageUrl: it.imageUrl, kind: 'product' });
      } else if (sec.type === 'services') {
        for (const it of sec.items) if (!map.has(it.id)) map.set(it.id, { id: it.id, name: it.name, priceXof: it.priceXof ?? 0, description: it.description ?? '', imageUrl: it.imageUrl, kind: 'service' });
      } else if (sec.type === 'pricing') {
        for (const it of sec.plans) if (!map.has(it.id)) map.set(it.id, { id: it.id, name: it.name, priceXof: it.priceXof, description: it.description ?? '', kind: 'package' });
      }
    }
  }
  return Array.from(map.values());
}

export default function ContentPanel({
  projectId,
  draft,
  palettes,
  onDraftUpdated,
}: {
  projectId: string;
  draft: SiteBlueprint;
  palettes: PaletteOption[];
  onDraftUpdated: (blueprint: SiteBlueprint, hasUnpublishedChanges: boolean, draftVersion: number) => void;
}) {
  const firstHero = useMemo(() => draft.pages.flatMap((p) => p.sections).find((s) => s.type === 'hero') as Extract<SiteBlueprint['pages'][number]['sections'][number], { type: 'hero' }> | undefined, [draft]);

  const [brandName, setBrandName] = useState(draft.brand.name);
  const [tagline, setTagline] = useState(draft.brand.tagline);
  const [heroTitle, setHeroTitle] = useState(firstHero?.title ?? '');
  const [heroSubtitle, setHeroSubtitle] = useState(firstHero?.subtitle ?? '');
  const [phone, setPhone] = useState(draft.contact.phone);
  const [whatsapp, setWhatsapp] = useState(draft.contact.whatsapp);
  const [city, setCity] = useState(draft.contact.city);
  const [address, setAddress] = useState(draft.contact.address);
  const [hours, setHours] = useState(draft.contact.hours ?? '');
  const [paletteColors, setPaletteColors] = useState<PaletteColors>(draft.brand.palette);
  const [allowCod, setAllowCod] = useState(draft.payment.allowCod);
  const [allowWhatsapp, setAllowWhatsapp] = useState(draft.payment.allowWhatsapp);
  const [pickupEnabled, setPickupEnabled] = useState(draft.payment.pickupEnabled);
  const [deliveryEnabled, setDeliveryEnabled] = useState(draft.payment.deliveryEnabled);
  const [zones, setZones] = useState<DeliveryZone[]>(draft.payment.deliveryZones);
  const [flatFee, setFlatFee] = useState<string>('');
  const [items, setItems] = useState<ItemRow[]>(() => extractUniqueItems(draft));
  const [newItemName, setNewItemName] = useState('');
  const [newItemPrice, setNewItemPrice] = useState('');
  const [newItemDesc, setNewItemDesc] = useState('');

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setBrandName(draft.brand.name);
    setTagline(draft.brand.tagline);
    setHeroTitle(firstHero?.title ?? '');
    setHeroSubtitle(firstHero?.subtitle ?? '');
    setPhone(draft.contact.phone);
    setWhatsapp(draft.contact.whatsapp);
    setCity(draft.contact.city);
    setAddress(draft.contact.address);
    setHours(draft.contact.hours ?? '');
    setPaletteColors(draft.brand.palette);
    setAllowCod(draft.payment.allowCod);
    setAllowWhatsapp(draft.payment.allowWhatsapp);
    setPickupEnabled(draft.payment.pickupEnabled);
    setDeliveryEnabled(draft.payment.deliveryEnabled);
    setZones(draft.payment.deliveryZones);
    setItems(extractUniqueItems(draft));
  }, [draft, firstHero]);

  const applyPatch = async (patch: Record<string, unknown>, successMsg?: string) => {
    setBusy(true);
    setMsg(null);
    const res = await patchStudioContent(projectId, patch);
    setBusy(false);
    if (!res.ok) {
      setMsg({ kind: 'err', text: res.error });
      return false;
    }
    onDraftUpdated(res.data.blueprint, res.data.hasUnpublishedChanges, res.data.draftVersion);
    setMsg({ kind: 'ok', text: successMsg || res.data.summaryFr || 'Brouillon mis à jour. Cliquez sur Publier pour mettre en ligne.' });
    return true;
  };

  const saveGeneral = async () => {
    const ok = await applyPatch({
      brandName, tagline, heroTitle, heroSubtitle, phone, whatsapp, city, address, hours,
      palette: paletteColors, allowCod, allowWhatsapp, pickupEnabled, deliveryEnabled,
      deliveryZones: zones,
      ...(flatFee.trim() ? { deliveryFeeXof: Number(flatFee.replace(/\D/g, '')) } : {}),
    });
    if (ok) setFlatFee('');
  };

  const saveItems = async () => {
    await applyPatch({
      itemUpdates: items.map((it) => ({ id: it.id, name: it.name, priceXof: Number(it.priceXof), description: it.description })),
    });
  };

  const addNewItem = async () => {
    const price = Number(newItemPrice.replace(/\D/g, ''));
    if (!newItemName.trim() || !Number.isFinite(price) || price < 100) {
      setMsg({ kind: 'err', text: 'Indiquez un nom d’article et un prix en FCFA valide (minimum 100).' });
      return;
    }
    const ok = await applyPatch({ newItem: { name: newItemName, priceXof: price, description: newItemDesc } });
    if (ok) { setNewItemName(''); setNewItemPrice(''); setNewItemDesc(''); }
  };

  const handleUploadForItem = async (itemId: string, file: File | undefined) => {
    if (!file) return;
    if (file.size > 1_500_000) {
      setMsg({ kind: 'err', text: 'Photo trop lourde (max 1,5 Mo).' });
      return;
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Lecture du fichier impossible'));
      reader.readAsDataURL(file);
    });
    setBusy(true);
    const up = await uploadSiteAsset(projectId, dataUrl);
    if (!up.ok) {
      setBusy(false);
      setMsg({ kind: 'err', text: up.error });
      return;
    }
    await applyPatch({ itemUpdates: [{ id: itemId, imageUrl: up.data.url }] }, 'Photo mise à jour.');
  };

  return (
    <div className="space-y-5 p-4 text-sm text-zinc-200">
      {msg && (
        <div className={`flex items-start justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs ${msg.kind === 'ok' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-red-500/30 bg-red-500/10 text-red-200'}`}>
          <span>{msg.text}</span>
          <button type="button" onClick={() => setMsg(null)} aria-label="Fermer"><X size={14} /></button>
        </div>
      )}

      <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h3 className="font-semibold text-white">Identité & texte d’accueil</h3>
        <label className="block space-y-1 text-xs text-zinc-400">Nom de l’entreprise
          <input value={brandName} onChange={(e) => setBrandName(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-emerald-400/60" />
        </label>
        <label className="block space-y-1 text-xs text-zinc-400">Slogan
          <input value={tagline} onChange={(e) => setTagline(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-emerald-400/60" />
        </label>
        <label className="block space-y-1 text-xs text-zinc-400">Titre principal (grand titre d’accueil)
          <input value={heroTitle} onChange={(e) => setHeroTitle(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-emerald-400/60" />
        </label>
        <label className="block space-y-1 text-xs text-zinc-400">Sous-titre d’accueil
          <textarea value={heroSubtitle} onChange={(e) => setHeroSubtitle(e.target.value)} rows={3} className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-emerald-400/60" />
        </label>
      </section>

      <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h3 className="font-semibold text-white">Couleurs du site</h3>
        <div className="flex flex-wrap gap-2">
          {palettes.map((p) => (
            <button
              key={p.id}
              type="button"
              title={`Palette ${p.id}`}
              onClick={() => setPaletteColors(p.palette)}
              className="flex overflow-hidden rounded-lg border border-white/15 ring-2 ring-transparent transition hover:ring-emerald-400/50"
            >
              {[p.palette.primary, p.palette.secondary, p.palette.accent, p.palette.bg].map((col, i) => (
                <span key={i} style={{ backgroundColor: col }} className="h-7 w-6" />
              ))}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 text-xs text-zinc-400">
          <span>Couleur principale :</span>
          <input type="color" value={paletteColors.primary} onChange={(e) => setPaletteColors((c) => ({ ...c, primary: e.target.value.toUpperCase() }))} className="h-8 w-12 cursor-pointer rounded bg-transparent" />
          <code className="text-zinc-300">{paletteColors.primary}</code>
        </div>
      </section>

      <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h3 className="font-semibold text-white">Contact & WhatsApp</h3>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-xs text-zinc-400">Téléphone
            <input value={phone} onChange={(e) => setPhone(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-white outline-none" />
          </label>
          <label className="block text-xs text-zinc-400">WhatsApp (+226…)
            <input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-white outline-none" />
          </label>
          <label className="block text-xs text-zinc-400">Ville
            <input value={city} onChange={(e) => setCity(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-white outline-none" />
          </label>
          <label className="block text-xs text-zinc-400">Horaires
            <input value={hours} onChange={(e) => setHours(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-white outline-none" />
          </label>
        </div>
        <label className="block text-xs text-zinc-400">Adresse complète
          <input value={address} onChange={(e) => setAddress(e.target.value)} className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-white outline-none" />
        </label>
      </section>

      <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h3 className="font-semibold text-white">Commande, paiement & livraison</h3>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <label className="flex items-center gap-2"><input type="checkbox" checked={allowCod} onChange={(e) => setAllowCod(e.target.checked)} className="accent-emerald-500" /> Paiement à la livraison</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={allowWhatsapp} onChange={(e) => setAllowWhatsapp(e.target.checked)} className="accent-emerald-500" /> Commande WhatsApp</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={pickupEnabled} onChange={(e) => setPickupEnabled(e.target.checked)} className="accent-emerald-500" /> Retrait sur place</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={deliveryEnabled} onChange={(e) => setDeliveryEnabled(e.target.checked)} className="accent-emerald-500" /> Livraison à domicile</label>
        </div>
        {deliveryEnabled && (
          <div className="space-y-2 pt-2">
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <span>Forfait unique (optionnel) :</span>
              <input value={flatFee} onChange={(e) => setFlatFee(e.target.value)} placeholder="Ex. 1500" inputMode="numeric" className="w-24 rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-white" />
              <span>FCFA pour toutes les zones</span>
            </div>
            {zones.map((z, i) => (
              <div key={i} className="flex items-center gap-2">
                <input value={z.label} onChange={(e) => setZones((prev) => prev.map((zz, j) => j === i ? { ...zz, label: e.target.value } : zz))} className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-xs text-white" />
                <input value={z.feeXof} onChange={(e) => setZones((prev) => prev.map((zz, j) => j === i ? { ...zz, feeXof: Number(e.target.value.replace(/\D/g, '')) || 0 } : zz))} className="w-20 rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-right text-xs text-white" />
                <button type="button" onClick={() => setZones((prev) => prev.filter((_, j) => j !== i))} className="text-zinc-500 hover:text-red-400" aria-label="Supprimer zone"><Trash2 size={14} /></button>
              </div>
            ))}
            <button type="button" onClick={() => setZones((prev) => [...prev, { label: 'Nouveau quartier / commune', feeXof: 1500 }])} className="inline-flex items-center gap-1 text-xs text-emerald-300 hover:underline"><Plus size={13} /> Ajouter une zone</button>
          </div>
        )}
        <button type="button" disabled={busy} onClick={() => void saveGeneral()} className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-zinc-950 hover:bg-emerald-400 disabled:opacity-60">
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          Enregistrer ces informations dans le brouillon
        </button>
      </section>

      <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-white">Articles, services & prix ({items.length})</h3>
          <button type="button" disabled={busy} onClick={() => void saveItems()} className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-60"><Check size={13} /> Sauver prix/textes</button>
        </div>
        <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
          {items.map((it, idx) => (
            <div key={it.id} className="space-y-2 rounded-xl border border-white/10 bg-black/20 p-3">
              <div className="flex items-center gap-2">
                {it.imageUrl && <img src={it.imageUrl} alt="" className="h-10 w-10 rounded-lg object-cover" />}
                <input value={it.name} onChange={(e) => setItems((prev) => prev.map((x, j) => j === idx ? { ...x, name: e.target.value } : x))} className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-xs font-semibold text-white" />
                <input value={it.priceXof} onChange={(e) => setItems((prev) => prev.map((x, j) => j === idx ? { ...x, priceXof: Number(e.target.value.replace(/\D/g, '')) || 0 } : x))} className="w-20 rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-right text-xs text-emerald-300" />
              </div>
              <div className="flex items-center justify-between gap-2">
                <input value={it.description} onChange={(e) => setItems((prev) => prev.map((x, j) => j === idx ? { ...x, description: e.target.value } : x))} placeholder="Description" className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-[11px] text-zinc-300" />
                {it.kind !== 'package' && (
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:border-emerald-400/40 hover:text-white">
                    <Upload size={11} /> Photo
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => void handleUploadForItem(it.id, e.target.files?.[0])} />
                  </label>
                )}
              </div>
            </div>
          ))}
        </div>
        <div className="space-y-2 border-t border-white/10 pt-3">
          <p className="text-xs font-semibold text-zinc-300">Ajouter un nouvel article</p>
          <div className="flex gap-2">
            <input value={newItemName} onChange={(e) => setNewItemName(e.target.value)} placeholder="Nom du produit / service" className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-2.5 py-2 text-xs text-white" />
            <input value={newItemPrice} onChange={(e) => setNewItemPrice(e.target.value.replace(/\D/g, ''))} placeholder="Prix FCFA" inputMode="numeric" className="w-24 rounded-lg border border-white/10 bg-black/30 px-2.5 py-2 text-xs text-white" />
          </div>
          <input value={newItemDesc} onChange={(e) => setNewItemDesc(e.target.value)} placeholder="Description courte (optionnel)" className="w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-2 text-xs text-white" />
          <button type="button" disabled={busy} onClick={() => void addNewItem()} className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-60"><Plus size={14} /> Ajouter au brouillon</button>
        </div>
      </section>
    </div>
  );
}
