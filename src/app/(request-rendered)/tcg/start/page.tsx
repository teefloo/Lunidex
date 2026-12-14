import type { Metadata } from 'next';
import { cache } from 'react';
import { TCGStartPage } from './TCGStartPage';
import { getServerLanguage, getServerT } from '@/lib/server-i18n';
import { getServerAuthUser } from '@/lib/auth/server';

const getTCGStartAuthUser = cache(getServerAuthUser);

export async function generateMetadata(): Promise<Metadata> {
  const [t, language, user] = await Promise.all([getServerT(), getServerLanguage(), getTCGStartAuthUser()]);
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

export default async function TCGStartRoute() {
  const user = await getTCGStartAuthUser();
  return <TCGStartPage initialAuthenticated={Boolean(user)} />;
}
