import { createHash } from 'node:crypto';
import type {
  SealedBoosterEntry,
  SealedPromoCardEntry,
  SealedReleasePrecision,
} from '@primedex/core/types/sealed';

export const POKEPEDIA_API_URL = 'https://www.pokepedia.fr/api.php';
export const POKEPEDIA_INFOBOX_TITLE = 'Modèle:Infobox Produit JCC';
export const POKEPEDIA_LICENSE = 'CC BY-NC-SA 3.0' as const;
export const POKEPEDIA_USER_AGENT = 'LunidexBot/1.0 (+https://lunidex.com; contact@lunidex.com)';

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_BACKOFF_MS = 500;
const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_POLITE_DELAY_MS = 120;

const FRENCH_MONTHS: Readonly<Record<string, number>> = {
  janvier: 1,
  fevrier: 2,
  mars: 3,
  avril: 4,
  mai: 5,
  juin: 6,
  juillet: 7,
  aout: 8,
  septembre: 9,
  octobre: 10,
  novembre: 11,
  decembre: 12,
};

const FRENCH_NUMBER_WORDS: Readonly<Record<string, number>> = {
  un: 1,
  une: 1,
  deux: 2,
  trois: 3,
  quatre: 4,
  cinq: 5,
  six: 6,
  sept: 7,
  huit: 8,
  neuf: 9,
  dix: 10,
  onze: 11,
  douze: 12,
};

export interface PokepediaPageInput {
  pageId: number;
  revisionId: number;
  title: string;
  wikitext: string;
  timestamp?: string;
}

export interface ParsedPokepediaProduct {
  pokepediaPageId: number;
  pokepediaRevisionId: number;
  pokepediaTitle: string;
  sourceUrl: string;
  license: typeof POKEPEDIA_LICENSE;
  variantKey: string;
  variantLabel?: string;
  variantNamesEn?: string[];
  nameFr: string | null;
  nameEn: string | null;
  productType: string | null;
  ean: string | null;
  releaseDateFr: string | null;
  releaseDatePrecision: SealedReleasePrecision;
  releaseDateAmNordRaw: string | null;
  expansions: string[];
  boosterCount: number | null;
  boosters: SealedBoosterEntry[];
  promoCards: SealedPromoCardEntry[];
  isFrenchExclusive: boolean;
  hasJumboCard: boolean;
  hasStampedCard: boolean;
  notes: string[];
  rawInfoboxCount: number;
  revisionTimestamp: string | null;
}

export interface FetchRetryOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
}

export interface PokepediaClientOptions extends FetchRetryOptions {
  apiUrl?: string;
  userAgent?: string;
  batchSize?: number;
  politeDelayMs?: number;
  existingRevisions?: ReadonlyMap<number, number>;
}

export interface PokepediaDownloadError {
  stage: 'embeddedin' | 'revisions' | 'parse';
  target: string;
  message: string;
}

export interface PokepediaCatalogDownloadResult {
  products: ParsedPokepediaProduct[];
  pageCount: number;
  redirectCount: number;
  unchangedPageCount: number;
  errorCount: number;
  errors: PokepediaDownloadError[];
  activePageIds?: number[];
  isCompleteListing?: boolean;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function stripDiacritics(input: string): string {
  return input.normalize('NFKD').replace(/\p{Diacritic}/gu, '');
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function stripCommentsAndRefs(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref\b[^/>]*\/>/gi, '')
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, '');
}

function replaceCommonInlineTemplates(text: string): string {
  return text
    .replace(/\{\{\s*Symbole JCC\s*\|\s*([^|}]+)[^}]*\}\}/gi, (_match, raw: string) => {
      const symbol = raw.trim();
      if (!symbol) return '';
      if (/^(ex|EX|GX|V|VMAX|VSTAR|BREAK|TURBO|TAG TEAM)$/i.test(symbol)) {
        return `-${symbol}`;
      }
      return ` ${symbol}`;
    })
    .replace(/\{\{\s*Jeu\s*\|\s*([^|}]+)[^}]*\}\}/gi, '$1')
    .replace(/\{\{\s*(?:nobr|nowrap|petites majuscules|sm|small)\s*\|\s*([^}]+)\}\}/gi, '$1')
    .replace(/\{\{\s*e\s*\}\}/g, 'e')
    .replace(/\{\{\s*1er\s*\}\}/gi, '1er')
    .replace(/\{\{\s*!\s*\}\}/g, '|');
}

function stripWikiLinks(text: string): string {
  let result = text;
  // Unwrap [[Target|Label]] -> Label and [[Target]] -> Target (skipping File:/Fichier:/Catégorie:)
  for (let pass = 0; pass < 3; pass += 1) {
    const next = result.replace(/\[\[([^\]]+)\]\]/g, (_match, inner: string) => {
      const trimmed = inner.trim();
      if (/^(?:Fichier|File|Image|Catégorie|Category):/i.test(trimmed)) {
        return '';
      }
      const pipeIndex = trimmed.lastIndexOf('|');
      if (pipeIndex !== -1) {
        return trimmed.slice(pipeIndex + 1).trim();
      }
      return trimmed.replace(/^:/, '').trim();
    });
    if (next === result) break;
    result = next;
  }
  return result;
}

function cleanWikiText(raw: string | undefined): string {
  if (!raw) return '';
  let text = stripCommentsAndRefs(raw);
  text = replaceCommonInlineTemplates(text);
  text = stripWikiLinks(text);
  text = text
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?(?:small|span|sup|sub|b|i|u|strong|em|center|div|p|nowiki)\b[^>]*>/gi, '')
    .replace(/'''+/g, '')
    .replace(/''/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return text;
}

function splitTopLevelPipes(body: string): string[] {
  const parts: string[] = [];
  let braceDepth = 0;
  let bracketDepth = 0;
  let start = 0;

  for (let i = 0; i < body.length; i += 1) {
    const two = body.slice(i, i + 2);
    if (two === '{{') {
      braceDepth += 1;
      i += 1;
      continue;
    }
    if (two === '}}' && braceDepth > 0) {
      braceDepth -= 1;
      i += 1;
      continue;
    }
    if (two === '[[') {
      bracketDepth += 1;
      i += 1;
      continue;
    }
    if (two === ']]' && bracketDepth > 0) {
      bracketDepth -= 1;
      i += 1;
      continue;
    }
    if (body[i] === '|' && braceDepth === 0 && bracketDepth === 0) {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(body.slice(start));
  return parts;
}

function extractTemplateBody(wikitext: string, startIndex: number): { body: string; endIndex: number } | null {
  let depth = 0;
  let i = startIndex;
  while (i < wikitext.length) {
    const two = wikitext.slice(i, i + 2);
    if (two === '{{') {
      depth += 1;
      i += 2;
      continue;
    }
    if (two === '}}') {
      depth -= 1;
      if (depth === 0) {
        return {
          body: wikitext.slice(startIndex + 2, i),
          endIndex: i + 2,
        };
      }
      i += 2;
      continue;
    }
    i += 1;
  }
  return null;
}

function extractNamedTemplateCalls(wikitext: string, namePattern: RegExp): string[] {
  const bodies: string[] = [];
  const source = stripCommentsAndRefs(wikitext);
  let i = 0;
  while (i < source.length) {
    const open = source.indexOf('{{', i);
    if (open === -1) break;
    const extracted = extractTemplateBody(source, open);
    if (!extracted) break;
    const parts = splitTopLevelPipes(extracted.body);
    const header = (parts[0] ?? '').trim();
    if (namePattern.test(header)) {
      bodies.push(extracted.body);
      i = extracted.endIndex;
      continue;
    }
    // Descend inside outer wrapper templates only if needed (move past opening {{).
    i = open + 2;
  }
  return bodies;
}

/**
 * Extracts all `{{Infobox Produit JCC ...}}` template calls from MediaWiki wikitext.
 * Handles nested `{{...}}` templates, `[[link|label]]`, HTML comments, and `<ref>` tags.
 */
export function extractInfoboxTemplates(wikitext: string): Array<Record<string, string>> {
  const bodies = extractNamedTemplateCalls(
    wikitext,
    /^Infobox[\s_]+Produit[\s_]+JCC$/i,
  );

  return bodies.map((body) => {
    const parts = splitTopLevelPipes(body);
    const fields: Record<string, string> = {};
    for (let i = 1; i < parts.length; i += 1) {
      const part = parts[i];
      if (!part) continue;
      const eqIndex = part.indexOf('=');
      if (eqIndex === -1) continue;
      const key = part.slice(0, eqIndex).trim().toLowerCase().replace(/\s+/g, ' ');
      const value = part.slice(eqIndex + 1).trim();
      if (key) {
        fields[key] = value;
      }
    }
    return fields;
  });
}

function isValidYmd(year: number, month: number, day: number): boolean {
  if (year < 1995 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

/**
 * Parses French/MediaWiki release dates without inventing missing day or month parts.
 */
export function parsePokepediaFrenchDate(
  raw: string | undefined,
): { value: string | null; precision: SealedReleasePrecision } {
  if (!raw) return { value: null, precision: 'unknown' };
  const withoutNoise = stripCommentsAndRefs(raw).trim();
  if (!withoutNoise) return { value: null, precision: 'unknown' };

  // Handle {{#time:...|YYYY-MM-DD}} (including single-digit day/month like 2022-07-1)
  const timeMatch = withoutNoise.match(/\{\{\s*#time\s*:[^|}]+\|\s*([^|}]+)\s*\}\}/i);
  const candidateRaw = timeMatch ? (timeMatch[1] ?? '').trim() : withoutNoise;

  // Handle {{Date|22|septembre|2023}} or {{date|septembre|2023}}
  const dateTemplateMatch = candidateRaw.match(/\{\{\s*date\s*\|([^}]+)\}\}/i);
  if (dateTemplateMatch) {
    const args = splitTopLevelPipes(dateTemplateMatch[1] ?? '')
      .map((a) => cleanWikiText(a))
      .filter((a) => a && !/^\d+=|^lang=|^cat/i.test(a));
    if (args.length >= 3) {
      const joined = `${args[0]} ${args[1]} ${args[2]}`;
      return parsePokepediaFrenchDate(joined);
    }
    if (args.length === 2) {
      return parsePokepediaFrenchDate(`${args[0]} ${args[1]}`);
    }
    if (args.length === 1) {
      return parsePokepediaFrenchDate(args[0]);
    }
  }

  const cleaned = cleanWikiText(candidateRaw);
  if (!cleaned || /^(?:inconnue?|n\/?a|tbd|à déterminer|\?|-)$/i.test(cleaned)) {
    return { value: null, precision: 'unknown' };
  }

  // ISO YYYY-MM-DD (allow 1-digit month/day)
  const isoDay = cleaned.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (isoDay) {
    const year = Number(isoDay[1]);
    const month = Number(isoDay[2]);
    const day = Number(isoDay[3]);
    if (isValidYmd(year, month, day)) {
      return { value: `${year}-${pad2(month)}-${pad2(day)}`, precision: 'day' };
    }
  }

  // ISO YYYY-MM
  const isoMonth = cleaned.match(/\b(\d{4})-(\d{1,2})\b/);
  if (isoMonth) {
    const year = Number(isoMonth[1]);
    const month = Number(isoMonth[2]);
    if (year >= 1995 && year <= 2100 && month >= 1 && month <= 12) {
      return { value: `${year}-${pad2(month)}`, precision: 'month' };
    }
  }

  const folded = stripDiacritics(cleaned).toLowerCase();

  // Quarter: e.g. "4e trimestre 2026", "1er trimestre 2025", "T4 2026", "Q4 2026"
  const quarterFr = folded.match(/\b([1-4])\s*(?:er|e|eme|i?eme)?\s*trimestre\s*(\d{4})\b/);
  if (quarterFr) {
    return { value: `${quarterFr[2]}-Q${quarterFr[1]}`, precision: 'quarter' };
  }
  const quarterShort = folded.match(/\b(?:q|t)\s*([1-4])\s*(\d{4})\b/);
  if (quarterShort) {
    return { value: `${quarterShort[2]}-Q${quarterShort[1]}`, precision: 'quarter' };
  }

  // French day month year: e.g. "22 septembre 2023", "1er janvier 2025"
  const frDay = folded.match(/\b(\d{1,2})(?:er)?\s+([a-z]+)\s+(\d{4})\b/);
  if (frDay) {
    const day = Number(frDay[1]);
    const month = FRENCH_MONTHS[frDay[2] ?? ''];
    const year = Number(frDay[3]);
    if (month && isValidYmd(year, month, day)) {
      return { value: `${year}-${pad2(month)}-${pad2(day)}`, precision: 'day' };
    }
  }

  // French month year: e.g. "septembre 2023", "juillet 2022"
  const frMonth = folded.match(/\b([a-z]+)\s+(\d{4})\b/);
  if (frMonth) {
    const month = FRENCH_MONTHS[frMonth[1] ?? ''];
    const year = Number(frMonth[2]);
    if (month && year >= 1995 && year <= 2100) {
      return { value: `${year}-${pad2(month)}`, precision: 'month' };
    }
  }

  // Year only
  const yearOnly = folded.match(/\b(199\d|20\d{2})\b/);
  if (yearOnly) {
    return { value: yearOnly[1] ?? null, precision: 'year' };
  }

  return { value: null, precision: 'unknown' };
}

/**
 * Cleans and validates an EAN/UPC barcode (8–14 digits only).
 */
export function parsePokepediaEan(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = cleanWikiText(raw).replace(/[\s\-_]/g, '');
  if (!/^[0-9]{8,14}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Parses a booster count field (supports sums such as "29 + 1 booster ...").
 */
export function parsePokepediaBoosterCount(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = cleanWikiText(raw);
  if (!cleaned) return null;

  // Handle explicit additive expressions like "29 + 1 booster ..."
  const sumMatch = cleaned.match(/^\s*(\d{1,3})\s*\+\s*(\d{1,3})\b/);
  if (sumMatch) {
    const total = Number(sumMatch[1]) + Number(sumMatch[2]);
    return Number.isSafeInteger(total) && total >= 0 && total <= 500 ? total : null;
  }

  const leadingInt = cleaned.match(/^\s*(\d{1,3})\b/);
  if (leadingInt) {
    const value = Number(leadingInt[1]);
    return Number.isSafeInteger(value) && value >= 0 && value <= 500 ? value : null;
  }

  const folded = stripDiacritics(cleaned).toLowerCase();
  const wordMatch = folded.match(/^(un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze)\b/);
  if (wordMatch) {
    return FRENCH_NUMBER_WORDS[wordMatch[1] ?? ''] ?? null;
  }

  return null;
}

function parseLeadingCount(text: string): number {
  const numeric = text.match(/\b(\d{1,3})\b/);
  if (numeric) return Number(numeric[1]);
  const folded = stripDiacritics(text).toLowerCase();
  const word = folded.match(/\b(un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze)\b/);
  if (word) return FRENCH_NUMBER_WORDS[word[1] ?? ''] ?? 1;
  return 1;
}

function extractSections(wikitext: string): Array<{ level: number; heading: string; content: string }> {
  const lines = wikitext.split(/\r?\n/);
  const sections: Array<{ level: number; heading: string; content: string }> = [];
  let current: { level: number; heading: string; lines: string[] } | null = null;

  for (const line of lines) {
    const headingMatch = line.match(/^(={2,5})\s*(.+?)\s*\1\s*$/);
    if (headingMatch) {
      if (current) {
        sections.push({
          level: current.level,
          heading: current.heading,
          content: current.lines.join('\n'),
        });
      }
      current = {
        level: (headingMatch[1] ?? '==').length,
        heading: cleanWikiText(headingMatch[2]),
        lines: [],
      };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) {
    sections.push({
      level: current.level,
      heading: current.heading,
      content: current.lines.join('\n'),
    });
  }
  return sections;
}

function cleanSetName(raw: string): string {
  return cleanWikiText(raw)
    .replace(/\s*\(JCC\)\s*$/i, '')
    .replace(/\s*[;.,:]+\s*$/, '')
    .replace(/^(?:de l'extension|de la série|des extensions|de l'[[])?\s*/i, '')
    .trim();
}

/**
 * Parses booster list entries from an infobox field or a `== Contenu ==` wikitext section.
 */
export function parsePokepediaBoosters(raw: string | undefined): SealedBoosterEntry[] {
  if (!raw) return [];
  const entries: SealedBoosterEntry[] = [];
  const lines = stripCommentsAndRefs(raw)
    .replace(/<br\s*\/?>/gi, '\n')
    .split(/\r?\n/);

  let inBoosterBlock = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Sub-bullet under a "boosters des extensions :" header
    if (line.startsWith('**') && inBoosterBlock) {
      const cleaned = cleanWikiText(line.replace(/^\*+\s*/, ''));
      if (!cleaned) continue;
      const multMatch = cleaned.match(/[×x*]\s*(\d{1,3})\b/i);
      const count = multMatch ? Number(multMatch[1]) : 1;
      const setNameFr = cleanSetName(cleaned.replace(/\(\s*[×x*]\s*\d{1,3}\s*\)/gi, '').replace(/[×x*]\s*\d{1,3}\b/gi, ''));
      if (setNameFr && setNameFr.length <= 140) {
        entries.push({ setNameFr, count, raw: cleaned });
      }
      continue;
    }

    const bulletText = line.replace(/^\*+\s*/, '');
    const foldedLine = stripDiacritics(bulletText).toLowerCase();
    if (!/\bboosters?\b/.test(foldedLine)) {
      if (line.startsWith('*') && !line.startsWith('**')) {
        inBoosterBlock = false;
      }
      continue;
    }

    // Check if this line introduces nested ** items
    if (/:\s*$/.test(bulletText) || /\bdes\s+extensions?\s*:/.test(foldedLine)) {
      inBoosterBlock = true;
      continue;
    }
    inBoosterBlock = false;

    const cleaned = cleanWikiText(bulletText);
    const count = parseLeadingCount(cleaned);

    // Match explicit pattern: "... booster(s) [de l'extension] <Set Name>"
    const afterKeyword = cleaned.match(/boosters?\s+(?:de\s+l['']extension\s+|de\s+|du\s+|d[''])?(.+)$/i);
    if (!afterKeyword) continue;

    const rawSet = cleanSetName(afterKeyword[1] ?? '');
    // Ignore non-set descriptive suffixes
    if (!rawSet || /^(?:de\s+)?(?:la|le|les)\s+(?:serie|collection)\b/i.test(stripDiacritics(rawSet))) {
      continue;
    }
    if (rawSet.length <= 140) {
      entries.push({
        setNameFr: rawSet,
        count,
        raw: cleaned,
      });
    }
  }

  return entries;
}

function parseCardReference(rawRef: string): { name: string; setCode?: string; cardNumber?: string; variantNote?: string } {
  const cleaned = cleanWikiText(rawRef);
  const parenMatch = cleaned.match(/^(.+?)\s*\(([^()]+)\)\s*$/);
  if (!parenMatch) {
    return { name: cleaned };
  }
  const name = (parenMatch[1] ?? '').trim();
  const descriptor = (parenMatch[2] ?? '').trim();

  // Common Poképédia card descriptor: "Promo SWSH 229", "Promo ME 107", "Promo DP 12", "Écarlate et Violet Couronne Stellaire 001"
  const promoCodeMatch = descriptor.match(/^Promo\s+([A-Z]{2,5})\s+(\d+[a-zA-Z]?)$/i);
  if (promoCodeMatch) {
    return {
      name,
      setCode: (promoCodeMatch[1] ?? '').toUpperCase(),
      cardNumber: promoCodeMatch[2] ?? undefined,
      variantNote: descriptor,
    };
  }

  const trailingNumberMatch = descriptor.match(/^(.+?)\s+(\d+(?:\/\d+)?[a-zA-Z]?)$/);
  if (trailingNumberMatch) {
    return {
      name,
      cardNumber: trailingNumberMatch[2] ?? undefined,
      variantNote: descriptor,
    };
  }

  return { name, variantNote: descriptor };
}

/**
 * Resolves a Poképédia promo card reference (e.g. `ME` + `009`, `SV` + `51`, `SWSH` + `229`)
 * into an exact TCGdex card ID using Lunidex's verified promo set conventions.
 * Returns `null` for unknown or non-deterministic set codes (never guesses).
 */
export function resolveTcgdexPromoCardId(
  setCode?: string,
  cardNumber?: string,
): string | null {
  if (!setCode || !cardNumber) return null;
  const code = setCode.trim().toUpperCase();
  const numMatch = cardNumber.trim().match(/^(\d+)([a-zA-Z]?)$/);
  if (!numMatch) return null;

  const digits = numMatch[1] ?? '';
  const suffix = (numMatch[2] ?? '').toLowerCase();
  if (!digits) return null;

  switch (code) {
    case 'ME':
    case 'MEP':
      return `mep-${digits.padStart(3, '0')}${suffix}`;
    case 'SV':
    case 'EV':
    case 'SVP':
      return `svp-${digits.padStart(3, '0')}${suffix}`;
    case 'SWSH':
    case 'EB':
    case 'SWSHP':
      return `swshp-SWSH${digits.padStart(3, '0')}${suffix}`;
    case 'SM':
    case 'SL':
    case 'SMP':
      return `smp-SM${digits.padStart(2, '0')}${suffix}`;
    case 'XY':
    case 'XYP':
      return `xyp-XY${digits.padStart(2, '0')}${suffix}`;
    case 'BW':
    case 'NB':
    case 'BWP':
      return `bwp-BW${digits.padStart(2, '0')}${suffix}`;
    default:
      return null;
  }
}

function detectStampInfo(contextText: string): { isStamped: boolean; stampText?: string } {
  const folded = stripDiacritics(contextText).toLowerCase();
  if (/logo\s+(?:de\s+l[''])?extension/.test(folded)) {
    return { isStamped: true, stampText: "Logo de l'extension" };
  }
  if (/\bstaff\b/.test(folded)) {
    return { isStamped: true, stampText: 'Staff' };
  }
  if (/avant[- ]premiere|\bprerelease\b/.test(folded)) {
    return { isStamped: true, stampText: 'Avant-première' };
  }
  if (/estampille|tamponne|\bstamped\b/.test(folded)) {
    return { isStamped: true, stampText: 'Estampillée' };
  }
  return { isStamped: false };
}

/**
 * Parses promo card entries from wikitext (supports `{{Carte JCC|...}}`, Jumbo subsections, and stamp cues).
 */
export function parsePokepediaPromoCards(raw: string | undefined): SealedPromoCardEntry[] {
  if (!raw) return [];
  const source = stripCommentsAndRefs(raw);
  const cards: SealedPromoCardEntry[] = [];
  const seen = new Set<string>();

  const sections = extractSections(source);
  const promoSections = sections.filter((section) =>
    /carte.*promo|promo.*carte|carte\s+jumbo|grand\s+format|geante/i.test(stripDiacritics(section.heading)),
  );
  const targetBlocks = promoSections.length > 0
    ? promoSections
    : [{ level: 2, heading: '', content: source }];

  for (const block of targetBlocks) {
    const headingIsJumbo = /jumbo|grand\s+format|geante/i.test(stripDiacritics(block.heading));
    const blockStamp = detectStampInfo(`${block.heading}\n${block.content}`);
    const templateBodies = extractNamedTemplateCalls(block.content, /^Carte[\s_]+JCC$/i);

    for (const body of templateBodies) {
      const parts = splitTopLevelPipes(body);
      let imageHint = '';
      let positionalRef = '';
      for (let i = 1; i < parts.length; i += 1) {
        const part = (parts[i] ?? '').trim();
        if (!part) continue;
        const eqIndex = part.indexOf('=');
        if (eqIndex !== -1) {
          const key = part.slice(0, eqIndex).trim().toLowerCase();
          const value = part.slice(eqIndex + 1).trim();
          if (key === 'image') imageHint = value;
          if (key === 'nom' && !positionalRef) positionalRef = value;
          continue;
        }
        if (!positionalRef) {
          positionalRef = part;
        }
      }
      if (!positionalRef) continue;

      const parsed = parseCardReference(positionalRef);
      const foldedRef = stripDiacritics(`${positionalRef} ${imageHint} ${block.heading}`).toLowerCase();
      const isJumbo = headingIsJumbo || /jumbo|grand\s+format|geante/.test(foldedRef);
      const imageStamp = detectStampInfo(imageHint);
      const isStamped = imageStamp.isStamped || blockStamp.isStamped;
      const stampText = imageStamp.stampText ?? blockStamp.stampText;

      const dedupeKey = `${parsed.name.toLowerCase()}|${parsed.setCode ?? ''}|${parsed.cardNumber ?? ''}|${isJumbo ? 'j' : 's'}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const tcgdexCardId = resolveTcgdexPromoCardId(parsed.setCode, parsed.cardNumber);

      cards.push({
        name: parsed.name,
        ...(parsed.setCode ? { setCode: parsed.setCode } : {}),
        ...(parsed.cardNumber ? { cardNumber: parsed.cardNumber } : {}),
        ...(tcgdexCardId ? { tcgdexCardId } : {}),
        isJumbo,
        isStamped,
        ...(stampText ? { stampText } : {}),
        ...(parsed.variantNote ? { variantNote: parsed.variantNote } : {}),
        raw: cleanWikiText(positionalRef),
      });
    }
  }

  return cards;
}

function slugifyVariantKey(raw: string): string {
  const slug = stripDiacritics(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  return slug || 'variant';
}

function buildSourceUrl(title: string): string {
  const encoded = encodeURIComponent(title.replace(/ /g, '_')).replace(/%2F/g, '/');
  return `https://www.pokepedia.fr/${encoded}`;
}

function extractExpansions(fields: Record<string, string>): string[] {
  const expansions: string[] = [];
  for (const key of ['extension', 'extension2', 'extension3', 'extension4']) {
    const val = cleanWikiText(fields[key]);
    if (val && !expansions.includes(val)) {
      expansions.push(val);
    }
  }
  return expansions;
}

function detectFrenchExclusive(wikitext: string): boolean {
  const folded = stripDiacritics(stripCommentsAndRefs(wikitext)).toLowerCase();
  return /exclusivit[e]?\s+fran[cç]aise|exclusif\s+(?:a|aux|en)\s+(?:la\s+)?france|exclusif\s+aux\s+magasins\s+.*leclerc/.test(folded);
}

const NON_VARIANT_IMAGE_SUFFIX_RE = /^(?:verso|recto|contenu|arriere|dos|interieur|ouvert|ouverture|face|avant|box|boite|pack|blister|etb|pokemon center|illustration|art|logo|dos de la boite|vue)\b/i;

function extractFileBaseName(rawField: string | undefined): string | null {
  if (!rawField) return null;
  const cleaned = stripCommentsAndRefs(rawField).trim();
  if (!cleaned) return null;
  // Match [[Fichier:Name.png|125px]] or bare Name.png
  const fileMatch = cleaned.match(/(?:Fichier|File|Image)\s*:\s*([^|\]]+)/i);
  const candidate = (fileMatch ? fileMatch[1] : cleaned.split('|')[0])?.trim();
  if (!candidate) return null;
  return candidate.replace(/\.(?:png|jpg|jpeg|webp|gif|svg)$/i, '').replace(/_/g, ' ').trim();
}

function deriveImageVariantLabel(fileBase: string, baseName: string): string | null {
  const foldedFile = stripDiacritics(fileBase).toLowerCase().replace(/\s+/g, ' ').trim();
  const foldedBase = stripDiacritics(baseName).toLowerCase().replace(/\s+/g, ' ').trim();
  if (!foldedFile || !foldedBase) return null;

  let suffix = '';
  if (foldedFile.startsWith(foldedBase)) {
    suffix = fileBase.slice(baseName.length).replace(/^[\s\-–—:,()]+|[\s\-–—:,()]+$/g, '').trim();
  } else {
    // Try stripping common parenthetical tags at end
    const paren = fileBase.match(/\(([^()]+)\)\s*$/);
    if (paren) {
      suffix = (paren[1] ?? '').trim();
    }
  }
  if (!suffix) return null;
  // Re-strip leading punctuation if case/diacritic length differed
  if (suffix.length >= fileBase.length) return null;
  const foldedSuffix = stripDiacritics(suffix).toLowerCase().trim();
  if (!foldedSuffix || foldedSuffix.length < 2) return null;
  if (NON_VARIANT_IMAGE_SUFFIX_RE.test(foldedSuffix)) return null;
  if (/^\d+(?:px)?$/i.test(foldedSuffix)) return null;
  return suffix;
}

function extractImageVariants(fields: Record<string, string>, baseName: string | null): string[] {
  if (!baseName) return [];
  const imageKeys = ['image', 'image2', 'image3', 'image4', 'image5'];
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const key of imageKeys) {
    const fileBase = extractFileBaseName(fields[key]);
    if (!fileBase) continue;
    const label = deriveImageVariantLabel(fileBase, baseName);
    if (!label) return [];
    const slug = slugifyVariantKey(label);
    if (seen.has(slug)) continue;
    seen.add(slug);
    labels.push(label);
  }
  return labels.length >= 2 ? labels : [];
}

function extractWikiLinkNames(text: string): string[] {
  const names: string[] = [];
  const re = /\[\[([^\]]+)\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const inner = (match[1] ?? '').trim();
    if (/^(?:Fichier|File|Image|Catégorie|Category):/i.test(inner)) continue;
    const pipe = inner.lastIndexOf('|');
    const name = (pipe !== -1 ? inner.slice(pipe + 1) : inner).trim();
    if (name && !names.includes(name)) {
      names.push(name);
    }
  }
  return names;
}

function extractGalleryVariants(
  wikitext: string,
  nameFr: string | null,
  nameEn: string | null,
): Array<{ key: string; label: string }> {
  const combinedTitle = stripDiacritics(`${nameFr ?? ''} ${nameEn ?? ''}`).toLowerCase();
  if (!/mini[\s-]?boite|mini[\s-]?tin/.test(combinedTitle)) {
    return [];
  }

  const sections = extractSections(wikitext);
  // Skip foreign/secondary imagery sections
  const primaryText = sections.length > 0
    ? sections
        .filter((s) => !/autres pays|imagerie|voir aussi/i.test(stripDiacritics(s.heading)))
        .map((s) => s.content)
        .join('\n')
    : wikitext;

  const galleryMatch = primaryText.match(/<gallery[^>]*>([\s\S]*?)<\/gallery>/i);
  if (!galleryMatch) return [];

  const lines = (galleryMatch[1] ?? '').split(/\r?\n/);
  const variants: Array<{ key: string; label: string }> = [];
  const seen = new Set<string>();

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || !line.includes('|')) continue;
    const pipeIdx = line.indexOf('|');
    const filePart = line.slice(0, pipeIdx).trim();
    const captionPart = line.slice(pipeIdx + 1).trim();
    const foldedBoth = stripDiacritics(`${filePart} ${captionPart}`).toLowerCase();
    if (/\b(?:verso|contenu|recto|arriere|dos|jeton|piece|coin|pokemon center)\b/.test(foldedBoth)) {
      continue;
    }

    const linkNames = extractWikiLinkNames(captionPart);
    if (linkNames.length === 0) continue;

    const cleanCaption = cleanWikiText(captionPart).replace(/[.;,]+$/, '').trim();
    const label = cleanCaption.replace(/^mini[\s-]?bo[iî]te\s+/i, '').trim() || linkNames.join(' & ');
    const key = slugifyVariantKey(linkNames.join(' '));
    if (seen.has(key)) continue;
    seen.add(key);
    variants.push({ key, label });
  }

  return variants.length >= 2 ? variants : [];
}

function assignPromosToVariant(
  wikitext: string,
  allPromos: SealedPromoCardEntry[],
  variantLabel: string,
  allVariantLabels: readonly string[],
): SealedPromoCardEntry[] {
  if (allPromos.length === 0 || allVariantLabels.length < 2) return allPromos;
  const sections = extractSections(wikitext);
  const promoText = sections
    .filter((s) => /carte.*promo|promo.*carte/i.test(stripDiacritics(s.heading)))
    .map((s) => s.content)
    .join('\n');
  if (!promoText) return allPromos;

  const foldedVariant = stripDiacritics(variantLabel).toLowerCase();
  const matched: SealedPromoCardEntry[] = [];

  // Split promo prose into clauses/sentences separated by ", tandis que", ".", ";", or newlines
  const clauses = promoText.split(/(?:,\s*tandis\s+que\s+|[.;\n]+)/i);
  for (const clause of clauses) {
    const foldedClause = stripDiacritics(clause).toLowerCase();
    if (!foldedClause.includes(foldedVariant)) continue;
    // Ensure the clause doesn't simultaneously mention another variant label
    const mentionsOther = allVariantLabels.some((other) => {
      const foldedOther = stripDiacritics(other).toLowerCase();
      return foldedOther !== foldedVariant && foldedClause.includes(foldedOther);
    });
    if (mentionsOther) continue;

    for (const promo of allPromos) {
      const foldedName = stripDiacritics(promo.name).toLowerCase();
      const mentionsCard =
        (promo.cardNumber && foldedClause.includes(promo.cardNumber.toLowerCase())) ||
        foldedClause.includes(foldedName);
      if (mentionsCard && !matched.includes(promo)) {
        matched.push(promo);
      }
    }
  }

  return matched.length > 0 ? matched : allPromos;
}

/**
 * Parses a Poképédia page into one or more physical product records
 * (one record per `{{Infobox Produit JCC}}` occurrence, or per distinct variant
 * extracted from multi-image infoboxes / Mini-boîte `<gallery>` blocks).
 */
export function parsePokepediaPage(page: PokepediaPageInput): ParsedPokepediaProduct[] {
  const infoboxes = extractInfoboxTemplates(page.wikitext);
  if (infoboxes.length === 0) return [];

  const sections = extractSections(page.wikitext);
  const contentSection = sections
    .filter((s) => /contenu/i.test(stripDiacritics(s.heading)))
    .map((s) => s.content)
    .join('\n');
  const parsedBoosters = parsePokepediaBoosters(contentSection);
  const parsedPromoCards = parsePokepediaPromoCards(page.wikitext);
  const isFrenchExclusive = detectFrenchExclusive(page.wikitext);
  const sourceUrl = buildSourceUrl(page.title);

  const usedVariantKeys = new Set<string>();
  const outputs: ParsedPokepediaProduct[] = [];

  infoboxes.forEach((fields, index) => {
    const nameFr = cleanWikiText(fields['nom']) || cleanWikiText(page.title) || null;
    const nameEn = cleanWikiText(fields['nomen']) || null;
    const productType = cleanWikiText(fields['type']) || null;
    const ean = parsePokepediaEan(fields['ean']);
    const release = parsePokepediaFrenchDate(fields['date-france']);
    const releaseDateAmNordRaw = cleanWikiText(fields['date-amnord']) || null;
    const expansions = extractExpansions(fields);
    const boosterCount = parsePokepediaBoosterCount(fields['nombre de boosters']);
    const promoCountField = cleanWikiText(fields['nombre de cartes promo']);
    const hasJumboCard =
      parsedPromoCards.some((c) => c.isJumbo === true) ||
      /jumbo|grand\s+format|geante/i.test(stripDiacritics(promoCountField));
    const hasStampedCard = parsedPromoCards.some((c) => c.isStamped === true);
    const boosters = parsedBoosters.length > 0 ? parsedBoosters : parsePokepediaBoosters(fields['boosters']);

    const baseNotes: string[] = [];
    if (promoCountField) {
      baseNotes.push(`Cartes promo (infobox): ${promoCountField}`);
    }

    if (infoboxes.length > 1) {
      const baseSlug = slugifyVariantKey(nameFr ?? nameEn ?? `variant-${index + 1}`);
      const variantKey = usedVariantKeys.has(baseSlug) ? `${baseSlug}-${index + 1}` : baseSlug;
      usedVariantKeys.add(variantKey);
      outputs.push({
        pokepediaPageId: page.pageId,
        pokepediaRevisionId: page.revisionId,
        pokepediaTitle: page.title,
        sourceUrl,
        license: POKEPEDIA_LICENSE,
        variantKey,
        nameFr,
        nameEn,
        productType,
        ean,
        releaseDateFr: release.value,
        releaseDatePrecision: release.precision,
        releaseDateAmNordRaw,
        expansions,
        boosterCount,
        boosters,
        promoCards: parsedPromoCards,
        isFrenchExclusive,
        hasJumboCard,
        hasStampedCard,
        notes: [...baseNotes, `Page multi-produits (${index + 1}/${infoboxes.length})`],
        rawInfoboxCount: infoboxes.length,
        revisionTimestamp: page.timestamp ?? null,
      });
      return;
    }

    // Single infobox: check for multi-image variants (e.g. ETB Méga-Gardevoir / Méga-Lucario)
    const imageVariantLabels = extractImageVariants(fields, nameFr);
    if (imageVariantLabels.length >= 2) {
      imageVariantLabels.forEach((label, vIdx) => {
        const variantKey = slugifyVariantKey(label);
        const variantPromos = assignPromosToVariant(page.wikitext, parsedPromoCards, label, imageVariantLabels);
        outputs.push({
          pokepediaPageId: page.pageId,
          pokepediaRevisionId: page.revisionId,
          pokepediaTitle: page.title,
          sourceUrl,
          license: POKEPEDIA_LICENSE,
          variantKey,
          variantLabel: label,
          nameFr,
          nameEn,
          productType,
          ean,
          releaseDateFr: release.value,
          releaseDatePrecision: release.precision,
          releaseDateAmNordRaw,
          expansions,
          boosterCount,
          boosters,
          promoCards: variantPromos,
          isFrenchExclusive,
          hasJumboCard: variantPromos.some((c) => c.isJumbo === true) || hasJumboCard,
          hasStampedCard: variantPromos.some((c) => c.isStamped === true),
          notes: [...baseNotes, `Variante (${vIdx + 1}/${imageVariantLabels.length}): ${label}`],
          rawInfoboxCount: infoboxes.length,
          revisionTimestamp: page.timestamp ?? null,
        });
      });
      return;
    }

    // Single infobox: check for Mini-boîte / Mini Tin <gallery> variants
    const galleryVariants = extractGalleryVariants(page.wikitext, nameFr, nameEn);
    if (galleryVariants.length >= 2) {
      galleryVariants.forEach((gv, vIdx) => {
        outputs.push({
          pokepediaPageId: page.pageId,
          pokepediaRevisionId: page.revisionId,
          pokepediaTitle: page.title,
          sourceUrl,
          license: POKEPEDIA_LICENSE,
          variantKey: gv.key,
          variantLabel: gv.label,
          nameFr,
          nameEn,
          productType,
          ean,
          releaseDateFr: release.value,
          releaseDatePrecision: release.precision,
          releaseDateAmNordRaw,
          expansions,
          boosterCount,
          boosters,
          promoCards: parsedPromoCards,
          isFrenchExclusive,
          hasJumboCard,
          hasStampedCard,
          notes: [...baseNotes, `Variante (${vIdx + 1}/${galleryVariants.length}): ${gv.label}`],
          rawInfoboxCount: infoboxes.length,
          revisionTimestamp: page.timestamp ?? null,
        });
      });
      return;
    }

    outputs.push({
      pokepediaPageId: page.pageId,
      pokepediaRevisionId: page.revisionId,
      pokepediaTitle: page.title,
      sourceUrl,
      license: POKEPEDIA_LICENSE,
      variantKey: 'default',
      nameFr,
      nameEn,
      productType,
      ean,
      releaseDateFr: release.value,
      releaseDatePrecision: release.precision,
      releaseDateAmNordRaw,
      expansions,
      boosterCount,
      boosters,
      promoCards: parsedPromoCards,
      isFrenchExclusive,
      hasJumboCard,
      hasStampedCard,
      notes: baseNotes,
      rawInfoboxCount: infoboxes.length,
      revisionTimestamp: page.timestamp ?? null,
    });
  });

  return outputs;
}

/**
 * Deterministic SHA-256 hex digest of a parsed Poképédia product payload.
 */
export function computePokepediaContentHash(product: ParsedPokepediaProduct): string {
  const canonical = JSON.stringify({
    pokepediaPageId: product.pokepediaPageId,
    pokepediaRevisionId: product.pokepediaRevisionId,
    pokepediaTitle: product.pokepediaTitle,
    variantKey: product.variantKey,
    variantLabel: product.variantLabel ?? null,
    nameFr: product.nameFr,
    nameEn: product.nameEn,
    productType: product.productType,
    ean: product.ean,
    releaseDateFr: product.releaseDateFr,
    releaseDatePrecision: product.releaseDatePrecision,
    expansions: product.expansions,
    boosterCount: product.boosterCount,
    boosters: product.boosters,
    promoCards: product.promoCards,
    isFrenchExclusive: product.isFrenchExclusive,
    hasJumboCard: product.hasJumboCard,
    hasStampedCard: product.hasStampedCard,
    notes: product.notes,
  });
  return createHash('sha256').update(canonical).digest('hex');
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const seconds = Number(headerValue.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1_000, 30_000);
  }
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.min(dateMs - Date.now(), 30_000));
  }
  return null;
}

/**
 * Performs a fetch with timeout and exponential backoff retry on HTTP 429 / 5xx and transient network errors.
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  options: FetchRetryOptions = {},
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
  const sleepImpl = options.sleepImpl ?? defaultSleep;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        ...init,
        signal: controller.signal,
      });
      if ((response.status === 429 || response.status >= 500) && attempt < maxRetries) {
        const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
        const delayMs = retryAfterMs ?? baseBackoffMs * 2 ** attempt;
        await sleepImpl(delayMs);
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < maxRetries) {
        await sleepImpl(baseBackoffMs * 2 ** attempt);
        continue;
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Request failed after retries.');
}

interface MediaWikiQueryResponse {
  continue?: Record<string, string>;
  query?: {
    embeddedin?: Array<{ pageid: number; title: string }>;
    redirects?: Array<{ from: string; to: string }>;
    pages?: Array<{
      pageid?: number;
      title: string;
      missing?: boolean;
      revisions?: Array<{
        revid?: number;
        timestamp?: string;
        slots?: {
          main?: {
            content?: string;
          };
        };
      }>;
    }>;
  };
  error?: { code?: string; info?: string };
}

function buildApiUrl(apiUrl: string, params: Record<string, string>): string {
  const url = new URL(apiUrl);
  for (const [key, value] of Object.entries({ ...params, format: 'json', formatversion: '2' })) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

/**
 * Lists all main-namespace page titles embedding `Modèle:Infobox Produit JCC`.
 */
export async function listPokepediaInfoboxTitles(
  options: PokepediaClientOptions = {},
): Promise<string[]> {
  const apiUrl = options.apiUrl ?? POKEPEDIA_API_URL;
  const userAgent = options.userAgent ?? POKEPEDIA_USER_AGENT;
  const politeDelayMs = options.politeDelayMs ?? DEFAULT_POLITE_DELAY_MS;
  const sleepImpl = options.sleepImpl ?? defaultSleep;

  const titles: string[] = [];
  const seen = new Set<string>();
  let eicontinue: string | undefined;

  do {
    const params: Record<string, string> = {
      action: 'query',
      list: 'embeddedin',
      eititle: POKEPEDIA_INFOBOX_TITLE,
      einamespace: '0',
      eilimit: '500',
    };
    if (eicontinue) {
      params.eicontinue = eicontinue;
    }

    const response = await fetchWithRetry(
      buildApiUrl(apiUrl, params),
      { headers: { 'User-Agent': userAgent, Accept: 'application/json' } },
      options,
    );
    if (!response.ok) {
      throw new Error(`Poképédia embeddedin HTTP ${response.status}`);
    }
    const payload = (await response.json()) as MediaWikiQueryResponse;
    if (payload.error) {
      throw new Error(`Poképédia API error: ${payload.error.info ?? payload.error.code ?? 'unknown'}`);
    }

    for (const item of payload.query?.embeddedin ?? []) {
      if (item.title && !seen.has(item.title)) {
        seen.add(item.title);
        titles.push(item.title);
      }
    }

    eicontinue = payload.continue?.eicontinue;
    if (eicontinue && politeDelayMs > 0) {
      await sleepImpl(politeDelayMs);
    }
  } while (eicontinue);

  return titles;
}

/**
 * Fetches lightweight revision IDs for incremental sync detection.
 */
export async function fetchPokepediaRevisionIds(
  titles: readonly string[],
  options: PokepediaClientOptions = {},
): Promise<Map<number, { title: string; revisionId: number }>> {
  const apiUrl = options.apiUrl ?? POKEPEDIA_API_URL;
  const userAgent = options.userAgent ?? POKEPEDIA_USER_AGENT;
  const batchSize = Math.min(Math.max(options.batchSize ?? DEFAULT_BATCH_SIZE, 1), 50);
  const politeDelayMs = options.politeDelayMs ?? DEFAULT_POLITE_DELAY_MS;
  const sleepImpl = options.sleepImpl ?? defaultSleep;

  const revisions = new Map<number, { title: string; revisionId: number }>();

  for (let i = 0; i < titles.length; i += batchSize) {
    const batch = titles.slice(i, i + batchSize);
    const url = buildApiUrl(apiUrl, {
      action: 'query',
      titles: batch.join('|'),
      prop: 'revisions',
      rvprop: 'ids',
      redirects: '1',
    });
    const response = await fetchWithRetry(
      url,
      { headers: { 'User-Agent': userAgent, Accept: 'application/json' } },
      options,
    );
    if (!response.ok) {
      throw new Error(`Poképédia revisions (ids) HTTP ${response.status}`);
    }
    const payload = (await response.json()) as MediaWikiQueryResponse;
    if (payload.error) {
      throw new Error(`Poképédia API error: ${payload.error.info ?? payload.error.code ?? 'unknown'}`);
    }

    for (const page of payload.query?.pages ?? []) {
      if (page.missing || !page.pageid) continue;
      const revId = page.revisions?.[0]?.revid;
      if (typeof revId === 'number' && revId > 0) {
        revisions.set(page.pageid, { title: page.title, revisionId: revId });
      }
    }

    if (i + batchSize < titles.length && politeDelayMs > 0) {
      await sleepImpl(politeDelayMs);
    }
  }

  return revisions;
}

/**
 * Fetches full wikitext content in batches (max 50 titles per request).
 */
export async function fetchPokepediaPages(
  titles: readonly string[],
  options: PokepediaClientOptions = {},
): Promise<{ pages: PokepediaPageInput[]; redirectCount: number; errors: PokepediaDownloadError[] }> {
  const apiUrl = options.apiUrl ?? POKEPEDIA_API_URL;
  const userAgent = options.userAgent ?? POKEPEDIA_USER_AGENT;
  const batchSize = Math.min(Math.max(options.batchSize ?? DEFAULT_BATCH_SIZE, 1), 50);
  const politeDelayMs = options.politeDelayMs ?? DEFAULT_POLITE_DELAY_MS;
  const sleepImpl = options.sleepImpl ?? defaultSleep;

  const pages: PokepediaPageInput[] = [];
  const errors: PokepediaDownloadError[] = [];
  const seenPageIds = new Set<number>();
  let redirectCount = 0;

  for (let i = 0; i < titles.length; i += batchSize) {
    const batch = titles.slice(i, i + batchSize);
    try {
      const url = buildApiUrl(apiUrl, {
        action: 'query',
        titles: batch.join('|'),
        prop: 'revisions',
        rvprop: 'ids|content|timestamp',
        rvslots: 'main',
        redirects: '1',
      });
      const response = await fetchWithRetry(
        url,
        { headers: { 'User-Agent': userAgent, Accept: 'application/json' } },
        options,
      );
      if (!response.ok) {
        errors.push({
          stage: 'revisions',
          target: `batch:${i}-${i + batch.length}`,
          message: `HTTP ${response.status}`,
        });
        continue;
      }
      const payload = (await response.json()) as MediaWikiQueryResponse;
      if (payload.error) {
        errors.push({
          stage: 'revisions',
          target: `batch:${i}-${i + batch.length}`,
          message: payload.error.info ?? payload.error.code ?? 'API error',
        });
        continue;
      }

      redirectCount += payload.query?.redirects?.length ?? 0;

      for (const page of payload.query?.pages ?? []) {
        if (page.missing || !page.pageid || seenPageIds.has(page.pageid)) continue;
        const rev = page.revisions?.[0];
        const wikitext = rev?.slots?.main?.content;
        if (!rev?.revid || typeof wikitext !== 'string') {
          errors.push({
            stage: 'revisions',
            target: page.title,
            message: 'Missing revision content',
          });
          continue;
        }
        seenPageIds.add(page.pageid);
        pages.push({
          pageId: page.pageid,
          revisionId: rev.revid,
          title: page.title,
          wikitext,
          timestamp: rev.timestamp,
        });
      }
    } catch (error) {
      errors.push({
        stage: 'revisions',
        target: `batch:${i}-${i + batch.length}`,
        message: error instanceof Error ? error.message : 'Unknown fetch error',
      });
    }

    if (i + batchSize < titles.length && politeDelayMs > 0) {
      await sleepImpl(politeDelayMs);
    }
  }

  return { pages, redirectCount, errors };
}

/**
 * Downloads and parses all Poképédia sealed product pages using `Modèle:Infobox Produit JCC`.
 * Supports incremental sync when `options.existingRevisions` (pageId -> revisionId) is supplied.
 */
export async function downloadPokepediaSealedCatalog(
  options: PokepediaClientOptions = {},
): Promise<PokepediaCatalogDownloadResult> {
  const titles = await listPokepediaInfoboxTitles(options);
  let titlesToFetch = titles;
  let unchangedPageCount = 0;
  let activePageIds: number[] | undefined;
  let isCompleteListing = false;

  if (options.existingRevisions && options.existingRevisions.size > 0) {
    const remoteRevisions = await fetchPokepediaRevisionIds(titles, options);
    activePageIds = [...remoteRevisions.keys()];
    isCompleteListing = true;
    const changedTitles: string[] = [];
    for (const [pageId, meta] of remoteRevisions) {
      const existingRev = options.existingRevisions.get(pageId);
      if (existingRev === meta.revisionId) {
        unchangedPageCount += 1;
      } else {
        changedTitles.push(meta.title);
      }
    }
    titlesToFetch = changedTitles;
  }

  const { pages, redirectCount, errors } = await fetchPokepediaPages(titlesToFetch, options);
  if (!isCompleteListing && errors.length === 0) {
    activePageIds = pages.map((p) => p.pageId);
    isCompleteListing = true;
  }
  const products: ParsedPokepediaProduct[] = [];

  for (const page of pages) {
    try {
      const parsed = parsePokepediaPage(page);
      products.push(...parsed);
    } catch (error) {
      errors.push({
        stage: 'parse',
        target: page.title,
        message: error instanceof Error ? error.message : 'Unknown parse error',
      });
    }
  }

  return {
    products,
    pageCount: pages.length,
    redirectCount,
    unchangedPageCount,
    errorCount: errors.length,
    errors,
    ...(activePageIds ? { activePageIds } : {}),
    isCompleteListing,
  };
}
