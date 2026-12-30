import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

export const metadata = { robots: { index: false, follow: true } };

export default async function TemplatesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  redirect(`/${locale}/studio`);
}
