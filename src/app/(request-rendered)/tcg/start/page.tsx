import type { Metadata } from 'next';
import { TCGStartPage } from './TCGStartPage';
import { getServerLanguage, getServerT } from '@/lib/server-i18n';
import { getServerAuthUser } from '@/lib/neon/auth';

export async function generateMetadata(): Promise<Metadata> {
  const [t, language, user] = await Promise.all([getServerT(), getServerLanguage(), getServerAuthUser()]);
  const title = t(user ? 'tcg.activation.start_title' : 'tcg.demo.start_title', {
    defaultValue: user ? 'Start your collection' : 'Try a set checklist',
  });
  const description = t('auth.signup_subtitle', { defaultValue: 'Sign in to save your Pokémon TCG collection online.' });

  return {
    title,
    description,
    alternates: { canonical: `/${language}/tcg/start` },
    robots: { index: false, follow: true },
  };
}

export default function TCGStartRoute() {
  return <TCGStartPage />;
}
