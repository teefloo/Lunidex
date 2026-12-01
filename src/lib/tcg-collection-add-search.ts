import type { TCGSet } from '@/types/tcg';

export interface TCGCollectorNumberFraction {
  localId: string;
  setCardCount: number;
}

export function parseTCGCollectorNumberFraction(value: string): TCGCollectorNumberFraction | null {
  const match = /^#?\s*(\d{1,4})\s*\/\s*(\d{1,4})$/.exec(value.trim());
  if (!match) return null;

  const localId = match[1];
  const setCardCount = Number(match[2]);
  if (!localId || !Number.isSafeInteger(setCardCount) || setCardCount < 1) return null;

  return { localId, setCardCount };
}

export function getTCGSetIdsForCollectorNumberFraction(
  value: string,
  sets: readonly TCGSet[],
): string[] {
  const fraction = parseTCGCollectorNumberFraction(value);
  if (!fraction) return [];

  const matchingIds = new Set<string>();
  for (const set of sets) {
    const matchesOfficialCount = set.cardCount?.official === fraction.setCardCount;
    const matchesTotalCount = set.cardCount?.total === fraction.setCardCount
      || set.totalCards === fraction.setCardCount;
    if (matchesOfficialCount || matchesTotalCount) matchingIds.add(set.id);
  }

  return [...matchingIds];
}

export function getTCGSearchSetId(value: string): string | null {
  const query = value.trim();
  const cardIdMatch = /\d/.test(query) && /^[a-z0-9][a-z0-9._:-]*-[a-z0-9][a-z0-9._:-]*$/i.test(query);
  if (cardIdMatch) return query.slice(0, query.lastIndexOf('-')) || null;
  if (/^[a-z][a-z0-9._-]*\d[a-z0-9._-]*$/i.test(query)) return query;
  return null;
}

export function shouldClearTCGSetFilter(
  searchTerm: string,
  resolvedSetIds: readonly string[],
  selectedSet: string | null | undefined,
): boolean {
  if (!selectedSet) return false;

  const explicitSetId = getTCGSearchSetId(searchTerm);
  if (explicitSetId) {
    return explicitSetId.toLocaleLowerCase() !== selectedSet.toLocaleLowerCase();
  }

  if (parseTCGCollectorNumberFraction(searchTerm)) {
    if (resolvedSetIds.length === 0) return false;
    return resolvedSetIds.length !== 1
      || resolvedSetIds[0]?.toLocaleLowerCase() !== selectedSet.toLocaleLowerCase();
  }

  return resolvedSetIds.length > 0
    && !resolvedSetIds.some((setId) => setId.toLocaleLowerCase() === selectedSet.toLocaleLowerCase());
}

export function getTCGSearchSetIds(
  searchTerm: string,
  resolvedSetIds: readonly string[],
  selectedSet: string | null | undefined,
): string[] {
  if (parseTCGCollectorNumberFraction(searchTerm)) return [...resolvedSetIds];

  if (selectedSet) {
    const selectedMatch = resolvedSetIds.find((setId) => setId.toLocaleLowerCase() === selectedSet.toLocaleLowerCase());
    if (selectedMatch) return [selectedMatch];
  }

  return [...resolvedSetIds];
}
