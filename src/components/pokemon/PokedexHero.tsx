import { getServerTForLanguage } from '@/lib/server-i18n';
import type { SupportedLanguage } from '@/lib/languages';
import HeroControls from './HeroControls';

export default function PokedexHero({ lang }: { lang: SupportedLanguage }) {
  const t = getServerTForLanguage(lang);

  return (
    <section aria-labelledby="pokedex-title" className="pokedex-hero-shell mx-auto w-full max-w-7xl px-5 pb-5 pt-4 md:px-8">
      <div className="mb-4">
        <h1 id="pokedex-title" className="text-2xl font-black leading-tight tracking-tight sm:text-3xl">
          {t('pokedex.title')}
        </h1>
      </div>
      <HeroControls />
      <p className="mt-3 max-w-3xl text-xs leading-5 text-foreground/50 sm:text-sm">
        {t('pokedex.description')}
      </p>
    </section>
  );
}
