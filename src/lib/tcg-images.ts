import type { TCGCard, TCGCardThirdParty, TCGCardVariantDetailed, TCGSet } from '@/types/tcg';
import { getTrustedOgImageUrl } from '@/lib/og/trusted-hosts';
import { getAnniversary30OfficialCardImage } from '@/lib/anniversary-30-images';

interface TCGImageCard {
  id: string;
  localId?: string;
  number?: string;
  image?: string;
  imageUrl?: string;
  set?: Pick<TCGSet, 'id' | 'name' | 'logo' | 'symbol' | 'serie'>;
  thirdParty?: Pick<TCGCardThirdParty, 'tcgplayer'>;
  variants_detailed?: Array<Pick<TCGCardVariantDetailed, 'type' | 'stamp' | 'foil' | 'thirdParty'>>;
}

export const TCG_CARD_PLACEHOLDER = '/images/pokemon-card-back.webp';

const OPTIMIZABLE_TCG_HOSTS = new Set([
  'assets.tcgdex.net',
  'images.tcgdex.net',
  'images.scrydex.com',
  'images.pokemontcg.io',
  'tcgplayer-cdn.tcgplayer.com',
]);

interface TCGSetLogoFallback {
  default: string;
  fr?: string;
}

// These exact assets were verified at their providers despite missing API
// fields. TCGdex has `/fr|en/me/30th/logo.png`; the Classic Collection shares
// that parent mark. The Pocket logos are official Press files from collections
// 5316 (Crimson Blaze) and 5444 (Paldean Wonders).
const TCG_SET_LOGO_FALLBACKS: Readonly<Record<string, TCGSetLogoFallback>> = {
  '30th': {
    default: '/images/tcg-set-logos/30th-celebration-en.webp',
    fr: '/images/tcg-set-logos/30th-celebration-fr.webp',
  },
  '30th-c': {
    default: '/images/tcg-set-logos/30th-celebration-en.webp',
    fr: '/images/tcg-set-logos/30th-celebration-fr.webp',
  },
  B1a: { default: '/images/tcg-set-logos/crimson-blaze-en.webp' },
  B2a: { default: '/images/tcg-set-logos/paldean-wonders-en.webp' },
};

// TCGdex lists these MEP promos but has not published their card scans or
// TCGplayer product IDs. Keep verified TCGplayer image IDs as a last resort,
// including in binders that otherwise restrict images to the selected language.
const TCGPLAYER_CARD_IMAGE_FALLBACKS: Readonly<Record<string, number>> = {
  'mep-055': 709969,
  'mep-056': 709970,
  'mep-057': 709971,
};

export function hasTCGCardImage(card: Pick<TCGCard, 'image' | 'imageUrl'>): boolean {
  return Boolean(card.image || card.imageUrl);
}

export function isOptimizableTcgImage(src: string): boolean {
  if (src.startsWith('/')) return true;
  if (/\.gif(?:$|\?)/i.test(src)) return false;
  try {
    return OPTIMIZABLE_TCG_HOSTS.has(new URL(src).hostname);
  } catch {
    return false;
  }
}

function appendFormat(base: string, ext: string): string {
  const stripped = base.replace(/\.(png|jpg|jpeg|gif|webp|avif|svg)$/i, '');
  return `${stripped}/${ext}`;
}

function replaceFormat(base: string, ext: 'webp' | 'png' | 'jpg'): string {
  const stripped = base.replace(/\.(png|jpg|jpeg|gif|webp|avif|svg)$/i, '');
  return `${stripped}.${ext}`;
}

function isTcgDexAsset(base: string): boolean {
  try {
    const hostname = new URL(base).hostname;
    return hostname === 'assets.tcgdex.net' || hostname === 'images.tcgdex.net';
  } catch {
    return false;
  }
}

function getEnglishTcgDexVariant(base: string): string | undefined {
  try {
    const url = new URL(base);
    if (url.hostname !== 'assets.tcgdex.net' && url.hostname !== 'images.tcgdex.net') return undefined;

    const segments = url.pathname.split('/');
    const languageIndex = 1;
    const language = segments[languageIndex];
    if (!/^[a-z]{2}(?:-[a-z]{2})?$/.test(language) || language === 'en') return undefined;

    segments[languageIndex] = 'en';
    url.pathname = segments.join('/');
    return url.toString();
  } catch {
    return undefined;
  }
}

function addTcgDexLanguageVariants(base: string | undefined | null): string[] {
  if (!base) return [];
  const englishVariant = getEnglishTcgDexVariant(base);
  // Keep the language returned by the API first. English is only a fallback
  // after the browser reports that the localized asset failed to load.
  return englishVariant ? [base, englishVariant] : [base];
}

function getAnniversary30ClassicImage(card: TCGImageCard): string | undefined {
  const cardIdPrefix = '30th-c-';
  const isClassicAnniversaryCard = card.set?.id === '30th-c' || card.id.startsWith(cardIdPrefix);
  if (!isClassicAnniversaryCard) return undefined;

  const localIds = [
    card.localId,
    card.number,
    card.id.startsWith(cardIdPrefix) ? card.id.slice(cardIdPrefix.length) : undefined,
  ];
  const numericLocalId = localIds.find((value) => value && /^\d{1,3}$/.test(value));
  const imageIndex = numericLocalId ? Number(numericLocalId) : 0;
  if (!Number.isInteger(imageIndex) || imageIndex < 1 || imageIndex > 30) return undefined;

  return getAnniversary30OfficialCardImage({ scope: 'classic-collection', imageIndex });
}

/**
 * Build a TCGdex image URL at the requested quality/format from a base image url
 * (with or without an extension). Returns undefined when no base is provided.
 */
export function buildTcgImageUrl(
  base: string | undefined | null,
  quality: 'low' | 'high' = 'low',
  ext: 'webp' | 'png' = 'webp',
): string | undefined {
  if (!base) return undefined;
  return appendFormat(base, `${quality}.${ext}`);
}

/**
 * Best PNG image URL for a card. satori (next/og) cannot decode WebP, and the
 * raw `imageUrl` from the API lacks the required quality suffix, so OG images
 * must use the `/high.png` variant built from `card.image`.
 */
export function getTCGCardPngImage(card: TCGCard): string | undefined {
  const candidate = card.image ? appendFormat(card.image, 'high.png') : card.imageUrl;
  const trustedCandidate = getTrustedOgImageUrl(candidate);
  return trustedCandidate || undefined;
}

export function getTCGCardImageCandidates(
  card: TCGImageCard,
  quality: 'low' | 'high' = 'high',
  options: { allowLanguageFallback?: boolean; language?: string } = {},
): string[] {
  const allowLanguageFallback = options.allowLanguageFallback !== false;
  const setId = card.set?.id;
  const localId = card.localId || card.number;
  const hasSetArtwork = Boolean(card.set?.logo || card.set?.symbol);
  const requestedLanguage = options.language ?? 'en';
  const imageLanguage = /^[a-z]{2}(?:-[a-z]{2})?$/.test(requestedLanguage) ? requestedLanguage : 'en';
  const synthesizedTcgDexImage = !card.image && !card.imageUrl && setId && localId && card.set?.serie?.id
    ? `https://assets.tcgdex.net/${imageLanguage}/${encodeURIComponent(card.set.serie.id)}/${encodeURIComponent(setId)}/${encodeURIComponent(localId)}`
    : undefined;
  const pokemonTcgFallbacks = setId && localId && hasSetArtwork
    ? [
        `https://images.pokemontcg.io/${encodeURIComponent(setId)}/${encodeURIComponent(localId)}_hires.png`,
        `https://images.pokemontcg.io/${encodeURIComponent(setId)}/${encodeURIComponent(localId)}.png`,
      ]
    : [];
  const cardBaseGroups = [card.image, card.imageUrl, synthesizedTcgDexImage]
    .map((base) => allowLanguageFallback ? addTcgDexLanguageVariants(base) : base ? [base] : [])
    .filter((group) => group.length > 0);
  const cardBases = cardBaseGroups.flat();
  const hasTcgDexSource = cardBases.some(isTcgDexAsset);
  const detailedVariants = card.variants_detailed ?? [];
  const unmarkedProductIds = detailedVariants
    .filter((variant) => !variant.stamp && !variant.foil)
    .map((variant) => variant.thirdParty?.tcgplayer);
  const markedProductIds = detailedVariants
    .filter((variant) => Boolean(variant.stamp || variant.foil))
    .map((variant) => variant.thirdParty?.tcgplayer);
  const tcgPlayerProductIds = [card.thirdParty?.tcgplayer, ...unmarkedProductIds, ...markedProductIds]
    .filter((productId): productId is number => typeof productId === 'number' && Number.isSafeInteger(productId) && productId > 0);
  const knownTcgPlayerFallback = TCGPLAYER_CARD_IMAGE_FALLBACKS[card.id.toLowerCase()];
  const tcgPlayerFallbacks = [...new Set([
    ...tcgPlayerProductIds,
    knownTcgPlayerFallback,
  ].filter((productId): productId is number => typeof productId === 'number'))]
    .map((productId) => `https://tcgplayer-cdn.tcgplayer.com/product/${productId}_in_1000x1000.jpg`);
  const anniversary30ClassicImage = getAnniversary30ClassicImage(card);
  const candidates = [
    ...cardBaseGroups.flatMap((group) => (
      group.some(isTcgDexAsset)
        ? (['webp', 'png', 'jpg'] as const).flatMap((ext) =>
            group.map((base) => appendFormat(base, `${quality}.${ext}`)),
          )
        : group
    )),
    ...(allowLanguageFallback && anniversary30ClassicImage ? [anniversary30ClassicImage] : []),
    ...(!allowLanguageFallback || hasTcgDexSource ? [] : pokemonTcgFallbacks),
    ...tcgPlayerFallbacks,
    TCG_CARD_PLACEHOLDER,
  ];

  return [...new Set(candidates.filter((value): value is string => Boolean(value)))];
}

/** Return resilient logo/symbol candidates, including the English TCGdex asset. */
export function getTCGSetImageCandidates(
  set: TCGSet,
  kind: 'logo' | 'symbol' = 'logo',
  options: { language?: string } = {},
): string[] {
  const source = kind === 'logo' ? set.logo : set.symbol;
  const bases = addTcgDexLanguageVariants(source);
  const candidates = isTcgDexAsset(bases[0] ?? '')
    ? (['png', 'webp', 'jpg'] as const).flatMap((ext) =>
        bases.map((base) => replaceFormat(base, ext)),
      )
    : bases;
  const logoFallback = kind === 'logo'
    ? TCG_SET_LOGO_FALLBACKS[set.id]
    : undefined;
  const localizedFallback = options.language === 'fr'
    ? logoFallback?.fr ?? logoFallback?.default
    : logoFallback?.default;

  return [...new Set([...candidates, ...(localizedFallback ? [localizedFallback] : [])])];
}
