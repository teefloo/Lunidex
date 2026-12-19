'use client';

import { useState } from 'react';
import { findPublicExpansionId, type PublicExpansionOption } from '@/lib/tcg-sealed-public-market';

export const DEFAULT_EXPANSION_DATALIST_ID = 'sealed-market-expansion-options';

interface ExpansionDatalistOption {
  getAttribute(name: string): string | null;
  value?: string;
}

export interface ExpansionDatalistLike {
  querySelectorAll(selector: string): ArrayLike<ExpansionDatalistOption>;
}

const EXPANSION_ID_PATTERN = /^(?:0|[1-9]\d{0,9})$/;
const HASH_EXPANSION_ID_PATTERN = /^#(\d{1,10})$/;
const MAX_EXPANSION_ID = 2_147_483_647;

export function readPublicExpansionOptions(datalist: ExpansionDatalistLike | null): PublicExpansionOption[] {
  if (!datalist) return [];
  const options: PublicExpansionOption[] = [];
  const nodes = datalist.querySelectorAll('option[data-expansion-id]');
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    const rawId = node.getAttribute('data-expansion-id');
    const label = node.value ?? node.getAttribute('value') ?? '';
    if (!rawId || !EXPANSION_ID_PATTERN.test(rawId) || !label) continue;
    const id = Number(rawId);
    if (Number.isSafeInteger(id) && id <= MAX_EXPANSION_ID) {
      options.push({ id, label });
    }
  }
  return options;
}

export function resolvePublicExpansionIdFromDatalist(
  value: string,
  datalist: ExpansionDatalistLike | null,
): number | undefined {
  const options = readPublicExpansionOptions(datalist);
  if (options.length === 0) return undefined;

  const matched = findPublicExpansionId(value, options);
  if (matched !== undefined) return matched;

  const hashMatch = HASH_EXPANSION_ID_PATTERN.exec(value.trim());
  if (!hashMatch) return undefined;
  const rawId = hashMatch[1];
  if (!EXPANSION_ID_PATTERN.test(rawId)) return undefined;
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id > MAX_EXPANSION_ID) return undefined;
  return options.some((option) => option.id === id) ? id : undefined;
}

export function PublicExpansionFilter({
  selectedId,
  selectedLabel,
  label,
  emptyLabel,
  hintId,
  datalistId = DEFAULT_EXPANSION_DATALIST_ID,
}: {
  selectedId?: number;
  selectedLabel?: string;
  label: string;
  emptyLabel: string;
  hintId: string;
  datalistId?: string;
}) {
  const [searchText, setSearchText] = useState(
    selectedLabel ?? (selectedId === undefined ? '' : `#${selectedId}`),
  );
  const [resolvedId, setResolvedId] = useState<number | undefined>(selectedId);

  return <label className="space-y-1 text-xs font-bold text-foreground/65">
    <span>{label}</span>
    <input
      type="search"
      list={datalistId}
      value={searchText}
      onChange={(event) => {
        const value = event.currentTarget.value;
        setSearchText(value);
        const datalist = document.getElementById(datalistId);
        setResolvedId(resolvePublicExpansionIdFromDatalist(value, datalist));
      }}
      placeholder={emptyLabel}
      aria-describedby={hintId}
      aria-autocomplete="list"
      className="glass-control h-11 w-full px-3 text-sm"
    />
    <input type="hidden" name="expansion" value={resolvedId ?? ''} />
  </label>;
}
