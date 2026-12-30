import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import StudioAuthGate from '@/components/studio/StudioAuthGate';
import StudioWorkspaceClient from '@/components/studio/StudioWorkspaceClient';

export const metadata: Metadata = {
  title: 'Studio — Modifier mon site',
  robots: { index: false, follow: false },
};

export default async function StudioWorkspacePage({
  params,
}: {
  params: Promise<{ locale: string; projectId: string }>;
}) {
  const { locale, projectId } = await params;
  setRequestLocale(locale);
  return (
    <StudioAuthGate>
      <StudioWorkspaceClient projectId={projectId} />
    </StudioAuthGate>
  );
}
