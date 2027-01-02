# Rapport — Suppression de `/_next/image` sur les chemins chauds et sérialisation Sharp OG

Branche : `fix/image-cpu-rest-app` (worktree `.worktrees/fix-image-cpu-rest-app`, basée sur `origin/master` `7f8404b7` post-#191)
Portée : locale uniquement (0 €, aucun push, aucune PR, aucun déploiement, #188 non touché, checkout principal intact).

## 1. Contexte

Après #191 (miniatures WebP préoptimisées pour `/fr/pokedex` et `LunidexLogo`), plusieurs composants chauds de l'accueil et de pages secondaires passaient encore par `/_next/image` (donc `sharp`/`libvips`). En production (conteneur 1 CPU, `VIPS_CONCURRENCY=1`), `VIPS_CONCURRENCY` borne les threads par opération mais pas les appels concurrents, ce qui provoquait une saturation CPU (`nr_throttled` élevé, 13 threads `libvips worker`, timeouts sur `healthz`/pages).

`images.unoptimized` reste volontairement à `false` dans `next.config.ts` afin de ne pas désactiver globalement `/_next/image` pour les URLs directes/bots hors chemins chauds.

## 2. Audit et changements (avant / après)

| Fichier | Avant | Après | Statut |
| --- | --- | --- | --- |
| `src/lib/pokemon-artwork.ts` | `shouldOptimizePokemonArtwork` ne sautait que les miniatures statiques et GIF animés | Ajoute `getOfficialArtworkUrl`, `getPokemonStaticThumbOrFallback`, `isPokeApiSpriteUrl` ; `shouldOptimizePokemonArtwork` retourne aussi `false` pour les URLs `raw.githubusercontent.com/PokeAPI/sprites/` (formes et fallbacks) | Modifié |
| `src/components/home/HomePokedexPreview.tsx` | `<Image>` pointait vers `official-artwork/25.png` via `/_next/image` | Utilise `getPokemonStaticThumbOrFallback(25)` (`/images/pokemon-thumbs/25-224.<hash>.webp`) + `unoptimized`, `alt`/`sizes` conservés | Modifié |
| `src/components/home/HomeTeamPreview.tsx` | `<Image>` pointait vers `official-artwork/${id}.png` via `/_next/image` (6 slots) | Utilise `getPokemonStaticThumbOrFallback(pokemon.id)` + `unoptimized`, `alt`/`sizes` conservés | Modifié |
| `src/components/layout/InstallPrompt.tsx` | `<Image src="/icon-192.png" width={40} height={40} />` (72 Ko via `/_next/image`) | `<Image src="/brand/lunidex-mark-128.webp" width={40} height={40} unoptimized />` (3,5 Ko, réutilise l'asset #191) | Modifié |
| `src/app/(request-rendered)/pokemon/[name]/PokemonDetailClient.tsx` | Artwork héro (`<Image src={artwork} ... preload />`) passait par `/_next/image` | Ajoute `unoptimized` (normal, shiny et formes chargés directement depuis PokéAPI ; `alt`, `sizes`, `width`, `height`, `preload` conservés) | Modifié |
| `src/app/(request-rendered)/30e-anniversaire/page.tsx` | Hero et produits (`mcdn.pokemon.com/.../f_auto/q_auto:best/...`) passaient par `/_next/image` | Ajoute `unoptimized` sur le héro et les visuels produits (déjà redimensionnés/optimisés par Cloudinary upstream) ; `alt`, `fill`, `priority`, `sizes` conservés | Modifié |
| `src/app/(request-rendered)/items/ItemsPageClient.tsx` | `<Image ... unoptimized />` déjà en place (l. 386) | Aucun changement nécessaire | Déjà conforme |
| `src/components/breeding/BreedingCalculator.tsx` | Les 2 `<Image ... unoptimized />` déjà en place (l. 171, 216) | Aucun changement nécessaire | Déjà conforme |
| `src/lib/og/sharp-queue.ts` | Aucune file d'attente pour les appels Sharp | Ajoute `createSerialQueue()` et `runOgSharpTask()` (concurrence max = 1, FIFO, propagation d'erreur sans bloquer la file) | Ajouté |
| `src/lib/og/optimize-png.ts` | `compressionLevel: 9`, appels `sharp()` non sérialisés | Exporte `OG_PNG_COMPRESSION_LEVEL = 6`, sérialise PNG et JPEG via `runOgSharpTask()` (fallback PNG hors de la closure pour éviter tout deadlock) ; dimensions, formats et headers inchangés | Modifié |
| `src/lib/og/assets.ts` | `sharp(data).png().toBuffer()` non sérialisé | Enveloppe la transcodification WebP/AVIF → PNG dans `runOgSharpTask()` | Modifié |

## 3. Tests ajoutés / mis à jour

- `src/lib/pokemon-artwork.test.ts` : couverture de `getPokemonStaticThumbOrFallback`, `isPokeApiSpriteUrl`, et de `shouldOptimizePokemonArtwork` pour miniatures statiques, URLs PokéAPI (formes/fallbacks) et chemins locaux.
- `src/components/home/HomePreviewImages.test.ts` : vérifie que `HomePokedexPreview` (1 image) et `HomeTeamPreview` (6 images) n'émettent aucun `/_next/image`, utilisent `/images/pokemon-thumbs/<id>-224.<hash>.webp`, ont `unoptimized: true` et conservent `alt` et `sizes`.
- `src/components/layout/InstallPrompt.test.ts` : vérifie `src="/brand/lunidex-mark-128.webp"` et `unoptimized` (`data-unoptimized="true"`).
- `src/lib/og/sharp-queue.test.ts` : vérifie la concurrence strictement égale à `1`, l'ordre FIFO, la propagation d'erreur sans blocage et le retour à `pendingCount === 0`.
- `src/lib/og/optimize-png.test.ts` : vérifie `OG_PNG_COMPRESSION_LEVEL === 6` et l'exécution concurrente (`Promise.all`) de 4 appels `optimizeOgPngResponse` / `optimizeOgImageResponse`.

## 4. Validation locale

Exécuté dans `.worktrees/fix-image-cpu-rest-app` :

- `npx vitest run ...` (6 fichiers, 29 tests) : **29/29 réussis**
- `npm run typecheck` : **OK** (code 0)
- `npx eslint ...` (14 fichiers touchés/créés) : **OK** (code 0)
- `npm run build` : **OK** (327/327 pages statiques générées ; avertissement préexistant `web-push` dans `/api/push/send/route.ts`)

## 5. Mesure Linux Docker (`--cpus=1.0`, `--memory=2560m`, `VIPS_CONCURRENCY=1`, `--read-only`)

Image temporaire `lunidex-fix-image-cpu:local` construite depuis le worktree, lancée avec les mêmes contraintes tmpfs/caps que la prod, puis supprimée après mesure.

| Étape | Résultat | Threads `libvips worker` | `cpu.stat` (`nr_periods` / `nr_throttled` / `throttled_usec`) | `usage_usec` |
| --- | --- | --- | --- | --- |
| État initial (après `/api/healthz` OK à la tentative 2) | Ready | `0` | `20` / `15` / `243419` | `1915957` |
| Accueil `/en` | HTTP `200`, `148 153 o`, `0,073 s`, **`/_next/image` = `0`** | `0` | — | — |
| Accueil `/fr` | HTTP `200`, `155 891 o`, `0,019 s`, **`/_next/image` = `0`** | `0` | `25` / `15` / `243419` (**+0 throttled**) | `2100549` (+184 592) |
| `/api/healthz` après accueil | HTTP `200`, `{"status":"ok"}`, `0,007 s` | `0` | — | — |
| `/brand/lunidex-mark-128.webp` | HTTP `200`, `image/webp`, `3 554 o` | `0` | — | — |
| 1 requête OG `/api/og/page?lang=fr` | HTTP `200`, `image/jpeg`, `160 156 o`, `1,373 s` | `5` | `41` / `24` / `691076` (+9 throttled) | `3536032` (+1 435 483) |
| 4 requêtes OG concurrentes + `/api/healthz` pendant la charge | 4× HTTP `200` `image/jpeg` (~148 Ko, `2,93–3,35 s`) ; `healthz` HTTP `200` en `0,434 s` | `13` | `76` / `57` / `8035179` (+33 throttled) | `6933548` (+3 397 516) |

## 6. Limites connues et observations

- **Objectif accueil atteint** : `0` référence `/_next/image`, `0` thread `libvips worker`, `0` période throttlée additionnelle sur `/en` et `/fr`, `healthz` en ~7 ms.
- **Threads `libvips worker` sous charge OG concurrente** : bien que `runOgSharpTask` sérialise strictement les appels `sharp()` côté JS (unitaire vérifié), la rafale de 4 requêtes `/api/og/page` a tout de même fait passer le nombre de threads `libvips worker` de `5` à `13` dans le conteneur 1 CPU. Aucun timeout `healthz` n'a eu lieu (`0,434 s`), mais une limitation additionnelle de la génération Satori/OG (hors `sharp`) reste à évaluer si des pics de bots OG persistent en production.
- `/_next/image` reste actif globalement (`images.unoptimized: false`) pour préserver l'optimisation des éventuelles URLs directes/bots hors chemins chauds.
- Aucun push, aucune PR, aucun déploiement effectué.

## 7. Revalidation avec `sharp.concurrency(1)`

- Typecheck et 24 tests ciblés au vert. La configuration explicite est présente dans le bundle Docker testé.
- `/en` et `/fr` ne contiennent aucune référence à `/_next/image`.
- Sur un cœur, quatre requêtes d’images de partage en parallèle ont toutes renvoyé un JPEG HTTP 200 en 3,59 à 3,91 s. La sonde de santé lancée pendant la rafale a répondu en 6,7 ms.
- Six relevés des threads libvips ont observé jusqu’à quatre threads en état R et onze en état S. Pendant la mesure, `nr_throttled` a augmenté de 39 et `throttled_usec` de 8 345 511. La saturation CPU sous charge soutenue reste à surveiller.
- L’image principale du détail Pokémon est servie directement. Sur l’échantillon Pikachu antérieur, elle pesait environ 360 Ko contre 21 Ko pour la variante optimisée.
