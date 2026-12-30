import { getLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { ArrowRight, Globe2, MessageCircle, Smartphone } from "lucide-react";

export default async function BfValueStrip() {
  const locale = await getLocale();
  const isFr = locale === "fr" || locale === "ar";

  const cards = isFr
    ? [
        { icon: Smartphone, title: "Paiement Mobile Money natif", text: "Orange Money, Moov Money, Wave et Telecel Money via YengaPay — plus paiement à la livraison et commande WhatsApp." },
        { icon: Globe2, title: "De la génération au domaine .bf", text: "Site publié immédiatement, hébergement inclus, aide à la recherche et à la liaison de votre propre domaine (.bf ou .com)." },
        { icon: MessageCircle, title: "Pensé pour le quotidien local", text: "Prix en FCFA, frais de livraison par commune, formulaires adaptés aux numéros +226 et aperçu mobile ultra-rapide." },
      ]
    : [
        { icon: Smartphone, title: "Mobile Money built in", text: "Orange Money, Moov Money, Wave and Telecel Money through YengaPay — plus cash on delivery and WhatsApp orders." },
        { icon: Globe2, title: "From prompt to your own domain", text: "Published immediately with hosting included, plus guided search and connection for your .bf or .com domain." },
        { icon: MessageCircle, title: "Built for local realities", text: "Prices in FCFA, delivery fees by commune, forms for +226 numbers and an ultra-fast mobile layout." },
      ];

  return (
    <section className="mx-auto w-full max-w-5xl px-4 pb-12 sm:px-6">
      <div className="grid gap-4 md:grid-cols-3">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <div key={c.title} className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
              <div className="mb-3 inline-flex rounded-xl bg-emerald-500/15 p-2 text-emerald-300"><Icon size={20} /></div>
              <h2 className="mb-1.5 text-sm font-bold text-white">{c.title}</h2>
              <p className="text-xs leading-relaxed text-zinc-400">{c.text}</p>
            </div>
          );
        })}
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.06] px-4 py-3 text-center text-xs text-zinc-300">
        <span>{isFr ? "Forfaits dès 5 000 FCFA / 30 jours, payables en Mobile Money (Orange, Moov, Wave)." : "Plans from 5,000 FCFA / 30 days, payable with Mobile Money (Orange, Moov, Wave)."}</span>
        <Link href="/pricing" className="inline-flex items-center gap-1 font-bold text-emerald-300 hover:underline">
          {isFr ? "Voir les tarifs" : "See pricing"} <ArrowRight size={13} />
        </Link>
      </div>
    </section>
  );
}
