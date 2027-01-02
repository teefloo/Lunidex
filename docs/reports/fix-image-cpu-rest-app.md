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
| `src/lib/og/sharp-queue.ts` | Aucune file d'attente ni verrouillage explicite de concurrence `sharp` | Ajoute `OG_SHARP_CONCURRENCY = 1`, `configureOgSharpConcurrency()`, `getEffectiveOgSharpConcurrency()`, `createSerialQueue()` et `runOgSharpTask()` : appelle explicitement `sharp.concurrency(1)` à l'import et avant chaque tâche sérialisée (FIFO, propagation d'erreur sans blocage) | Ajouté |
| `src/lib/og/optimize-png.ts` | `compressionLevel: 9`, appels `sharp()` non sérialisés | Exporte `OG_PNG_COMPRESSION_LEVEL = 6`, sérialise PNG et JPEG via `runOgSharpTask()` (fallback PNG hors de la closure pour éviter tout deadlock) ; dimensions, formats et headers inchangés | Modifié |
| `src/lib/og/assets.ts` | `sharp(data).png().toBuffer()` non sérialisé | Enveloppe la transcodification WebP/AVIF → PNG dans `runOgSharpTask()` | Modifié |

Compatibilité `sharp.concurrency(1)` vérifiée : les seuls appelants runtime de `sharp` sous `src/` sont `src/lib/og/optimize-png.ts` et `src/lib/og/assets.ts` (routes OG côté serveur). Valeur effective mesurée :
- Node local (sans `VIPS_CONCURRENCY`) : `4` avant, **`1`** après `sharp.concurrency(1)`.
- Conteneur Docker (`VIPS_CONCURRENCY=1`) : **`1`** par défaut, **`1`** après `sharp.concurrency(1)`.

## 3. Tests ajoutés / mis à jour

- `src/lib/pokemon-artwork.test.ts` : couverture de `getPokemonStaticThumbOrFallback`, `isPokeApiSpriteUrl`, et de `shouldOptimizePokemonArtwork` pour miniatures statiques, URLs PokéAPI (formes/fallbacks) et chemins locaux.
- `src/components/home/HomePreviewImages.test.ts` : vérifie que `HomePokedexPreview` (1 image) et `HomeTeamPreview` (6 images) n'émettent aucun `/_next/image`, utilisent `/images/pokemon-thumbs/<id>-224.<hash>.webp`, ont `unoptimized: true` et conservent `alt` et `sizes`.
- `src/components/layout/InstallPrompt.test.ts` : vérifie `src="/brand/lunidex-mark-128.webp"` et `unoptimized` (`data-unoptimized="true"`).
- `src/lib/og/sharp-queue.test.ts` : vérifie la concurrence strictement égale à `1`, l'ordre FIFO, la propagation d'erreur sans blocage, le retour à `pendingCount === 0` et l'application effective de `sharp.concurrency(1)` à l'import comme après une modification externe (`sharp.concurrency(4)` → restauré à `1` dans `runOgSharpTask`).
- `src/lib/og/optimize-png.test.ts` : vérifie `OG_PNG_COMPRESSION_LEVEL === 6` et l'exécution concurrente (`Promise.all`) de 4 appels `optimizeOgPngResponse` / `optimizeOgImageResponse`.

## 4. Validation locale

Exécuté dans `.worktrees/fix-image-cpu-rest-app` :

- `npx vitest run ...` (6 fichiers, 30 tests) : **30/30 réussis**
- `npm run typecheck` : **OK** (code 0)
- `npx eslint ...` (14 fichiers touchés/créés) : **OK** (code 0)
- `npm run build` : **OK** (327/327 pages statiques générées ; avertissement préexistant `web-push` dans `/api/push/send/route.ts`)
- `git diff --check` : **OK** (aucun espace de fin de ligne)

## 5. Mesure Linux Docker (`--cpus=1.0`, `--memory=2560m`, `VIPS_CONCURRENCY=1`, `--read-only`)

Image temporaire `lunidex-fix-image-cpu:local` construite depuis le worktree, lancée avec les mêmes contraintes tmpfs/caps que la prod (`--read-only`, `--cap-drop ALL`, `--pids-limit 256`, `--cpus=1.0`, `--memory=2560m`, `VIPS_CONCURRENCY=1`), puis supprimée après mesure.

### Rejeu post-`sharp.concurrency(1)`

| Étape | Résultat | Threads `libvips worker` | `cpu.stat` (`nr_periods` / `nr_throttled` / `throttled_usec`) | `usage_usec` |
| --- | --- | --- | --- | --- |
| Valeur `sharp.concurrency()` dans le conteneur | `default_with_VIPS_CONCURRENCY_1: 1`, `after_sharp_concurrency_1: 1` | `0` | — | — |
| Accueil `/en` + `/fr` + `healthz` | `/en` HTTP `200` (`148 153 o`, `0,072 s`, **`/_next/image` = `0`**) ; `/fr` HTTP `200` (`155 891 o`, `0,658 s`, **`/_next/image` = `0`**) ; `healthz` HTTP `200` (`0,024 s`) | `0` | avant : `19 / 12 / 308519` → après : `28 / 19 / 1042671` (delta : `+9 / +7 / +734152 µs`) | `1762362 → 2648073` (`+885 711 µs`) |
| Rafale de 4 OG (`/api/og/page?lang=fr&title=Burst1..4`) | **4× HTTP `200`** `image/jpeg` : `148 996 o` (`2,860 s`), `149 295 o` (`3,157 s`), `149 510 o` (`3,273 s`), `149 307 o` (`3,351 s`) | Pic total **`13`** ; pic **`R=4`** ; pic **`S=13`** (26 échantillons, 17 avec `R > 0`) | avant : `29 / 19 / 1042671` → après : `64 / 52 / 8706742` (**delta : `+35 / +33 / +7 664 071 µs`**) | `2683092 → 6128551` (`+3 445 459 µs`) |
| `/api/healthz` concurrent pendant la rafale OG | Check 1 (+0,3 s) : HTTP `200` `{"status":"ok"}` (`0,275 s`) ; Check 2 (+0,8 s) : HTTP `200` `{"status":"ok"}` (`0,044 s`) | Pendant la rafale (voir ci-dessus) | — | — |

Détail de l'échantillonnage `R`/`S` des threads `libvips worker` (boucle `/proc/1/task/*/comm` + `State:` pendant la rafale) :
- `samples=26`, `r_nonzero_samples=17`
- `max_total=13` (`sample=11 total=13 R=1 S=12 other=0`)
- `max_R=4` (`sample=9 total=12 R=4 S=8 other=0`, également `R=4` aux échantillons `13`, `17`, `20`)
- `max_S=13` (`sample=25 total=13 R=0 S=13 other=0`)

## 6. Limites connues et portée des mesures

- **Objectif accueil atteint** : `0` référence `/_next/image` sur `/en` et `/fr`, `0` thread `libvips worker` après l'accueil, `/api/healthz` en `0,024 s`.
- **Limite de poids de l'artwork détail non optimisé (`PokemonDetailClient.tsx`)** : l'ajout de `unoptimized` supprime le CPU `sharp`/`libvips` côté serveur, mais sert directement les PNG officiels PokéAPI 475×475 depuis `raw.githubusercontent.com` (typiquement ~60–250 Ko selon l'espèce au lieu de ~15–40 Ko en WebP redimensionné). Ce compromis préserve la netteté du héro (`384×384`, hover `×1,1`) tout en évitant la contention 1 CPU.
- **Threads `libvips worker` pendant une rafale OG concurrente** : malgré `VIPS_CONCURRENCY=1`, `sharp.concurrency(1)` et la sérialisation JS des appels `sharp()` dans `runOgSharpTask`, la rafale de 4 requêtes `/api/og/page` a atteint **13 threads `libvips worker`** (pic **`R=4`**, pic **`S=13`**) et `delta throttled_usec = +7 664 071 µs` (`33/35` périodes throttlées). Les 4 réponses OG ont réussi (`200 image/jpeg`) et `/api/healthz` est resté réactif (`0,275 s` / `0,044 s`), mais une limitation additionnelle de la génération OG (rendu Satori/ImageResponse et pool interne natif) reste pertinente si des rafales de bots OG surviennent en production.
- **Portée des mesures** : les relevés Docker ont été exécutés localement sur Docker Desktop Linux (`--cpus=1.0`, `--memory=2560m`, `--read-only`, tmpfs/caps alignés sur la production), sans Caddy, sans trafic VPS OVH ni latence réseau externe réelle. Ils valident l'absence de `/_next/image` sur l'accueil, la sérialisation effective des appels `sharp()` OG, l'application de `sharp.concurrency(1)` et la disponibilité de `/api/healthz` ; les temps absolus et ratios de throttling cgroup varient selon la charge de l'hôte.
- `/_next/image` reste actif globalement (`images.unoptimized: false`) pour préserver l'optimisation des éventuelles URLs directes/bots hors chemins chauds.
- Aucun push, aucune PR, aucun déploiement, aucune modification de `#188` ni de la journalisation.
