import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { getPokemonDetailCached as getPokemonDetail } from '@/lib/api/server-cache';
import { isSupportedLanguage, type SupportedLanguage } from '@/lib/languages';
import { normalizeOgPokemonName } from '@/lib/og/input';
import { optimizeOgImageResponse } from '@/lib/og/optimize-png';
import { renderPokemonOgImageResponse } from '@/lib/og/render-pokemon';
import type { PokemonDetail } from '@/types/pokemon';

export const runtime = 'nodejs';

export async function GET(request: NextRequest): Promise<Response> {
  const search = request.nextUrl.searchParams;
  const name = normalizeOgPokemonName(search.get('name'));
  const langParam = search.get('lang') ?? 'en';
  const lang: SupportedLanguage = isSupportedLanguage(langParam) ? langParam : 'en';

  if (!name) {
    return NextResponse.json({ error: 'Invalid Pokémon name' }, { status: 400 });
  }

  let pokemon: PokemonDetail;
  try {
    pokemon = await getPokemonDetail(name);
  } catch (error) {
    const status = error && typeof error === 'object' && 'response' in error
      ? (error as { response?: { status?: unknown } }).response?.status
      : undefined;
    if (status === 404) {
      return NextResponse.json({ error: 'Pokémon not found' }, { status: 404 });
    }
    throw error;
  }

  const image = await renderPokemonOgImageResponse({
    pokemon,
    requestedName: name,
    lang,
    includeCacheHeaders: true,
  });

  return optimizeOgImageResponse(image);
}
