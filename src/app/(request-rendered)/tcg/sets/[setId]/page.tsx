import type { TFunction } from 'i18next';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import Header from '@/components/layout/Header';
import { Breadcrumbs } from '@/components/layout/Breadcrumbs';
import { ShareButton } from '@/components/share/ShareButton';
import { TCGImageWithFallback } from '@/components/tcg/TCGImageWithFallback';
import { getTCGSetCached, getTCGSetCardsCached } from '@/lib/api/server-cache';
import { isTcgLangSupported } from '@/lib/api/tcg';
import { buildInLanguage, localeHref } from '@/lib/seo';
import { getServerLanguage, getServerT } from '@/lib/server-i18n';
import { languageToOpenGraphLocale, supportedLanguages, type SupportedLanguage } from '@/lib/languages';
import { getTCGCardImageCandidates, getTCGSetImageCandidates } from '@/lib/tcg-images';
import { buildTCGDetailPath, getTCGSetCardCount, getTCGSetPreviewCards, isIndexableTCGSetCardList } from '@/lib/tcg-seo';
import { serializeJsonLd } from '@/lib/json-ld';
import { SITE_NAME, SITE_URL } from '@/lib/site';
import { normalizeTCGCardLanguage, type TCGCardLanguage } from '@/lib/tcg-language';
import { getTCGRarityLabel } from '@/lib/tcg-labels';
import { isEditorialIndexable } from '@/lib/editorial';

export const revalidate = 3600;

interface PageProps {
  params: Promise<{ setId: string }>;
  searchParams: Promise<{ tcgLang?: string | string[] | undefined }>;
}

function buildSetLanguages(setId: string, tcgLanguage: TCGCardLanguage): Record<string, string> {
  const path = buildTCGDetailPath('sets', setId, tcgLanguage);
  const languages = supportedLanguages.reduce<Record<string, string>>((result, language) => {
      result[language] = `/${language}${path}`;
      return result;
    }, {});

  return { ...languages, 'x-default': `/en${path}` };
}

function formatReleaseDate(value: string | undefined, language: SupportedLanguage): string {
  if (!value || Number.isNaN(Date.parse(value))) return '—';
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(value));
}

function formatSetMetaDescription(
  t: TFunction,
  name: string,
  releaseDate: string,
): string {
  const hasDate = releaseDate !== '—';
  const raw = t('tcg.set_meta_description', { name, releaseDate: hasDate ? releaseDate : '' });
  return hasDate ? raw : raw.replace(/\s*\(\s*\)|\s*（\s*）/g, '');
}

function translateCardCategory(
  category: string,
  t: TFunction,
): string {
  const key = category === 'Pokemon'
    ? 'tcg.card_category_pokemon'
    : category === 'Trainer'
      ? 'tcg.card_category_trainer'
      : category === 'Energy'
        ? 'tcg.card_category_energy'
        : null;

  return key ? t(key, { defaultValue: category }) : category;
}

function buildChecklist(
  cards: Awaited<ReturnType<typeof getTCGSetCardsCached>>,
  language: SupportedLanguage,
  tcgLanguage: TCGCardLanguage,
  t: TFunction,
) {
  return cards.map((card) => {
    const collectorNumber = card.localId || card.number || card.id;
    const metadata = [
      card.rarity ? `${t('tcg.rarity')}: ${getTCGRarityLabel(card.rarity, t)}` : null,
      card.category ? `${t('tcg.card_category')}: ${translateCardCategory(card.category, t)}` : null,
      card.types?.length ? `${t('tcg.types')}: ${card.types.map((type) => t(`types.${type}`, { defaultValue: type })).join(', ')}` : null,
      typeof card.hp === 'number' ? `${t('stats.hp')}: ${card.hp}` : null,
    ]
      .filter((value): value is string => Boolean(value))
      .join(' · ');

    const cardHref = `${localeHref(`/tcg/cards/${encodeURIComponent(card.id)}`, language)}?tcgLang=${encodeURIComponent(tcgLanguage)}`;
    return (
      <li key={card.id}>
        <Link
          href={cardHref}
          prefetch={false}
          aria-label={t('tcg.open_card_detail', { name: card.name })}
          className="flex min-h-16 items-start gap-3 px-4 py-3 transition-colors hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60 sm:items-center sm:gap-5"
        >
          <span className="w-20 shrink-0 font-mono text-xs font-bold text-foreground/80 sm:w-24">{collectorNumber}</span>
          <span className="min-w-0 flex-1">
            <span className="block font-bold text-foreground">{card.name}</span>
            {metadata && <span className="mt-1 block text-xs leading-5 text-foreground/80">{metadata}</span>}
          </span>
          <span className="hidden shrink-0 text-xs font-black uppercase tracking-[0.08em] text-primary sm:inline">{t('tcg.card_row_hint')}</span>
        </Link>
      </li>
    );
  });
}

async function getSetPageData(setId: string, language: TCGCardLanguage) {
  const set = await getTCGSetCached(setId, language);
  if (!set) return null;

  const cards = await getTCGSetCardsCached(setId, language);
  return { set, cards, isIndexable: isIndexableTCGSetCardList(set, cards) };
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { setId } = await params;
  const language = await getServerLanguage();
  const query = await searchParams;
  const requestedTcgLanguage = Array.isArray(query.tcgLang) ? query.tcgLang[0] : query.tcgLang;
  const tcgLanguage = normalizeTCGCardLanguage(requestedTcgLanguage, 'en') as TCGCardLanguage;
  const t = await getServerT();
  const data = await getSetPageData(setId, tcgLanguage);

  if (!data) notFound();

  const releaseDate = formatReleaseDate(data.set.releaseDate, language);
  const title = t('tcg.set_meta_title', { name: data.set.name, releaseDate });
  const description = formatSetMetaDescription(t, data.set.name, releaseDate);
  const canonicalLanguage = language;
  const canonicalPath = buildTCGDetailPath('sets', setId, tcgLanguage);
  const ogImage = `${SITE_URL}/api/og/tcg-set?set=${encodeURIComponent(setId)}&lang=${tcgLanguage}`;

  return {
    title: { absolute: title },
    description,
    robots: data.isIndexable && isTcgLangSupported(tcgLanguage)
      ? { index: true, follow: true }
      : { index: false, follow: true },
    alternates: {
      canonical: `/${canonicalLanguage}${canonicalPath}`,
      languages: buildSetLanguages(setId, tcgLanguage),
    },
    openGraph: {
      title,
      description,
      url: `/${canonicalLanguage}${canonicalPath}`,
      type: 'website',
      locale: languageToOpenGraphLocale[canonicalLanguage],
      siteName: SITE_NAME,
      images: [{ url: ogImage, width: 1200, height: 630, alt: data.set.name }],
    },
    twitter: { card: 'summary_large_image', title, description, images: [ogImage] },
  };
}

export default async function TCGSetPage({ params, searchParams }: PageProps) {
  const { setId } = await params;
  const language = await getServerLanguage();
  const query = await searchParams;
  const requestedTcgLanguage = Array.isArray(query.tcgLang) ? query.tcgLang[0] : query.tcgLang;
  const tcgLanguage = normalizeTCGCardLanguage(requestedTcgLanguage, 'en') as TCGCardLanguage;
  const t = await getServerT();
  const data = await getSetPageData(setId, tcgLanguage);

  if (!data) notFound();

  const { set, cards, isIndexable } = data;
  const releaseDate = formatReleaseDate(set.releaseDate, language);
  const declaredTotal = getTCGSetCardCount(set);
  const total = declaredTotal || cards.length;
  const itemListTotal = isIndexable ? total : cards.length;
  const previewCards = getTCGSetPreviewCards(cards);
  const path = buildTCGDetailPath('sets', setId, tcgLanguage);
  const pageTitle = t('tcg.set_meta_title', { name: set.name, releaseDate });
  const pageDescription = formatSetMetaDescription(t, set.name, releaseDate);
  const setUrl = `${SITE_URL}${localeHref(path, language)}`;
  const setImage = getTCGSetImageCandidates(set);
  const collectionPage = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    '@id': `${setUrl}#collection`,
    name: pageTitle,
    description: pageDescription,
    url: setUrl,
    inLanguage: buildInLanguage(language),
    isPartOf: { '@id': `${SITE_URL}/#website` },
    about: { '@type': 'Thing', name: 'Pokémon Trading Card Game' },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: itemListTotal,
      itemListElement: cards.map((card, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: card.name,
        url: `${SITE_URL}${localeHref(`/tcg/cards/${encodeURIComponent(card.id)}`, language)}?tcgLang=${encodeURIComponent(tcgLanguage)}`,
      })),
    },
  };
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: t('common.home', { defaultValue: 'Home' }), item: `${SITE_URL}/${language}` },
      { '@type': 'ListItem', position: 2, name: t('tcg.page_heading', { defaultValue: 'TCG Catalog' }), item: `${SITE_URL}/${language}/tcg` },
      { '@type': 'ListItem', position: 3, name: set.name, item: setUrl },
    ],
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(collectionPage) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }} />
      <div className="app-page">
        <Header />
        <Breadcrumbs
          items={[
            { label: t('common.home', { defaultValue: 'Home' }), href: `/${language}` },
            { label: t('tcg.page_heading', { defaultValue: 'TCG Catalog' }), href: `/${language}/tcg?tcgLang=${encodeURIComponent(tcgLanguage)}` },
            { label: set.name },
          ]}
          homeLabel={t('common.home', { defaultValue: 'Home' })}
        />
        <main className="page-shell pb-24" aria-labelledby="tcg-set-title">
          <section className="page-surface mt-6 grid gap-7 px-5 py-7 sm:px-8 md:grid-cols-[minmax(0,1fr)_auto] md:items-center md:py-9">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.16em] text-primary">
                {t('tcg.set_landing_checklist', { defaultValue: 'Pokémon TCG set checklist' })}
              </p>
              <h1 id="tcg-set-title" className="mt-3 text-3xl font-black tracking-tight sm:text-5xl">
                {set.name} — {t('tcg.set_landing_checklist', { defaultValue: 'Card list and checklist' })}
              </h1>
              <p className="mt-4 max-w-2xl text-base leading-7 text-foreground/65">{pageDescription}</p>
              <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold text-foreground/80">
                <span>{t('tcg.activation.card_total', { count: total })}</span>
                <span>{releaseDate}</span>
                {set.serie?.name ? <span>{t('tcg.series', { defaultValue: 'Series' })}: {set.serie.name}</span> : null}
                {set.cardCount?.official ? <span>{t('tcg.official_count', { defaultValue: 'Official' })}: {set.cardCount.official}</span> : null}
              </div>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link
                  href={`${localeHref(`/tcg/collection/${tcgLanguage}/${encodeURIComponent(set.id)}`, language)}?activation=1`}
                  className="inline-flex min-h-12 items-center rounded-sm bg-primary px-5 text-sm font-black text-primary-foreground shadow-[4px_4px_0_hsl(var(--foreground)/0.18)] transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                >
                  {t('tcg.activation.choose_set')}
                </Link>
                <ShareButton
                  url={localeHref(path, language)}
                  title={pageTitle}
                  description={pageDescription}
                  label={t('share_menu.label', { defaultValue: 'Share' })}
                />
              </div>
            </div>
            {setImage.length > 0 ? (
              <div className="flex min-h-40 items-center justify-center rounded-sm border border-border/40 bg-muted/25 p-5 md:min-h-52 md:min-w-52">
                <TCGImageWithFallback candidates={setImage} alt={`${set.name} logo`} width={220} height={180} sizes="220px" className="max-h-44 w-auto object-contain" />
              </div>
            ) : null}
          </section>

          {isEditorialIndexable(language) ? (
            <section className="mx-auto mt-8 max-w-4xl" aria-labelledby="tcg-set-editorial-title">
              <h2 id="tcg-set-editorial-title" className="text-xl font-black tracking-tight sm:text-2xl">
                {t('tcg.set_editorial_heading', { name: set.name })}
              </h2>
              <p className="mt-2 text-sm leading-7 text-foreground/70">
                {t('tcg.set_editorial_body', { name: set.name })}
              </p>
            </section>
          ) : null}

          <section className="mt-10" aria-labelledby="tcg-set-checklist-title">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs font-black uppercase tracking-[0.16em] text-primary">{t('tcg.page_eyebrow', { defaultValue: 'Catalog' })}</p>
                <h2 id="tcg-set-checklist-title" className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">
                  {t('tcg.set_landing_checklist', { defaultValue: 'Card checklist' })}
                </h2>
              </div>
              <span className="text-sm font-semibold text-foreground/55">{t('tcg.activation.card_total', { count: total })}</span>
            </div>

            {previewCards.length > 0 ? (
              <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {previewCards.map((card) => (
                  <Link
                    key={card.id}
                    href={`${localeHref(`/tcg/cards/${encodeURIComponent(card.id)}`, language)}?tcgLang=${encodeURIComponent(tcgLanguage)}`}
                    prefetch={false}
                    aria-label={t('tcg.open_card_detail', { name: card.name })}
                    className="group rounded-sm border border-border/35 bg-card/45 p-2 transition-colors hover:border-primary/50 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                  >
                    <TCGImageWithFallback
                      candidates={getTCGCardImageCandidates(card)}
                      alt={card.name}
                      width={240}
                      height={336}
                      sizes="(min-width: 1024px) 15vw, (min-width: 640px) 28vw, 45vw"
                      className="aspect-[5/7] w-full rounded-sm object-contain"
                    />
                    <span className="mt-2 block truncate px-1 pb-1 text-xs font-bold text-foreground/70 group-hover:text-primary">{card.name}</span>
                    <span className="flex items-center justify-between gap-2 px-1 pb-1 text-[10px] font-bold uppercase tracking-[0.06em] text-foreground/85">
                      <span>{card.localId || card.number || card.id}</span>
                      {card.rarity ? <span className="truncate text-right">{getTCGRarityLabel(card.rarity, t)}</span> : null}
                    </span>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="mt-5 rounded-sm border border-dashed border-border/40 p-8 text-center text-sm text-foreground/60">{t('tcg.no_cards', { defaultValue: 'No cards found' })}</p>
            )}

            {cards.length > 0 ? (
              <section className="mt-10" aria-labelledby="tcg-set-complete-list-title">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="text-xs font-black uppercase tracking-[0.16em] text-primary">
                      {t('tcg.set_landing_showing', { shown: previewCards.length, total: cards.length })}
                    </p>
                    <h3 id="tcg-set-complete-list-title" className="mt-2 text-xl font-black tracking-tight sm:text-2xl">
                      {t('tcg.set_landing_complete', { defaultValue: 'Complete card checklist' })}
                    </h3>
                  </div>
                  <span className="text-sm font-semibold text-foreground/55">{cards.length} {t('tcg.cards', { defaultValue: 'cards' })}</span>
                </div>
                <ol
                  className="mt-5 divide-y divide-border/35 overflow-hidden rounded-sm border border-border/45 bg-card/35"
                >
                  {buildChecklist(cards, language, tcgLanguage, t)}
                </ol>
              </section>
            ) : null}
            {!isIndexable ? (
              <p className="mt-5 rounded-sm border border-dashed border-border/40 p-4 text-center text-sm text-foreground/60">
                {t('tcg.set_landing_unavailable', { defaultValue: 'The complete card list is temporarily unavailable.' })}
              </p>
            ) : null}
          </section>

          <section className="mt-10 rounded-sm border border-primary/20 bg-primary/5 p-5 sm:p-7" aria-labelledby="tcg-set-tracker-title">
            <h2 id="tcg-set-tracker-title" className="text-2xl font-black tracking-tight sm:text-3xl">
              {t('tcg.activation.start_title')}
            </h2>
            <p className="mt-3 max-w-2xl text-sm leading-7 text-foreground/65">
              {t('tcg.activation.start_description')}
            </p>
            <Link
              href={`${localeHref(`/tcg/collection/${tcgLanguage}/${encodeURIComponent(set.id)}`, language)}?activation=1`}
              className="mt-5 inline-flex min-h-12 items-center rounded-sm bg-primary px-5 text-sm font-black text-primary-foreground shadow-[4px_4px_0_hsl(var(--foreground)/0.18)] transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
            >
              {t('tcg.activation.choose_set')}
            </Link>
          </section>

          <nav className="mt-8 border-t border-border/35 pt-6" aria-label={t('faq.related_links_label')}>
            <ul className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm font-semibold text-foreground/75">
              <li>
                <Link
                  href={localeHref('/tcg/sealed/market', language)}
                  className="inline-flex min-h-11 items-center underline decoration-border/70 underline-offset-4 transition-colors hover:text-primary hover:decoration-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                >
                  {t('tcg.nav_sealed_market')}
                </Link>
              </li>
              <li>
                <Link
                  href={localeHref('/tcg/booster-value', language)}
                  className="inline-flex min-h-11 items-center underline decoration-border/70 underline-offset-4 transition-colors hover:text-primary hover:decoration-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                >
                  {t('booster_guides.links.value')}
                </Link>
              </li>
              <li>
                <Link
                  href={localeHref('/tcg/pull-rates', language)}
                  className="inline-flex min-h-11 items-center underline decoration-border/70 underline-offset-4 transition-colors hover:text-primary hover:decoration-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                >
                  {t('booster_guides.links.pull')}
                </Link>
              </li>
            </ul>
          </nav>
        </main>
      </div>
    </>
  );
}
