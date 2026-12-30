import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import LegacyGenerationView from './LegacyGenerationView';

export const metadata = { robots: { index: false, follow: false } };

export default async function GenerationRoute({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale }, sp] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  if (sp.legacy === '1') {
    return <LegacyGenerationView />;
  }
  redirect(`/${locale}/studio`);
}
