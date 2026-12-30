import { Suspense } from 'react';
import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import StudioAuthGate from '@/components/studio/StudioAuthGate';
import StudioHomeClient from '@/components/studio/StudioHomeClient';

export const metadata: Metadata = {
  title: 'AI-Website Studio — Créateur de sites Burkina Faso',
  description: 'Générez un site professionnel avec Mobile Money YengaPay, WhatsApp, livraison par commune et nom de domaine au Burkina Faso.',
};

export default async function StudioPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <StudioAuthGate>
      <Suspense fallback={<div className="min-h-screen bg-[#0B0F14]" />}>
        <StudioHomeClient />
      </Suspense>
    </StudioAuthGate>
  );
}
