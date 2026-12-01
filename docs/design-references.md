# Références de design Lunidex

Cette sélection documente la direction retenue, les motifs étudiés et leur adaptation au code de Lunidex. Elle accompagne les règles du [design system](../DESIGN.md).

## Direction retenue

Le système reprend une composition éditoriale de catalogue, un fond papier chaud et une encre charbon. Les illustrations de cartes et les Pokémon apportent la couleur, tandis que le violet signale les actions, la progression et les éléments sélectionnés. En thème sombre, le fond charbon et les surfaces de carte renforcent cette hiérarchie. Les motifs de référence sont réinterprétés avec les styles et composants déjà présents dans le projet.

## Références et décisions

| Source | Motif étudié | Adaptation retenue |
| --- | --- | --- |
| [Refero Styles, Ramp](https://styles.refero.design/style/b38702a0-75ab-474c-9106-00b624535825) | Fond papier et encre, alignement à gauche, rythme régulier des espacements, grandes zones de lecture |
| [Refero Styles, Linear](https://styles.refero.design/style/90ce5883-bb24-4466-93f7-801cd617b0d1) | Contraste du thème sombre et signal de sélection discret |
| [UI Style Guide, minimalisme suisse](https://www.uistyleguide.com/style/minimalism-swiss-style) | Grille nette, hiérarchie typographique, espace négatif |
| [ReUI, filtres](https://reui.io/docs/components/base/filters) | Puces de filtre lisibles en ligne, état actif explicite, accès aux réglages avancés et nombre de règles actives |
| [ReUI, navigation latérale](https://reui.io/components/sidebar) | Destination active claire, groupes concis, structure commune entre ordinateur et mobile |
| [ReUI, états vides](https://reui.io/components/empty) | Explication de l'état, illustration ou icône de contexte, action suivante liée au parcours |
| [VantaUI, interfaces produit](https://www.vantaui.com/) et [aperçus de produits](https://www.vantaui.com/updates) | Structure de navigation et séparation entre barre d'actions et contenu visibles dans les aperçus publics |
| [React Bits, Stack](https://reactbits.dev/components/stack) | Composition en 2D où chaque carte conserve position et rotation. Lunidex privilégie une mise en scène statique des cartes pour éviter un contrôle de glisser-déposer supplémentaire. [Code et réglages](https://reactbits.dev/r/Stack-TS-TW.json) |
| [Aceternity UI, Focus Cards](https://ui.aceternity.com/components/focus-cards) | Interaction partagée par index qui floute et réduit les cartes voisines. Lunidex retient une emphase locale sur une carte au survol ou au focus clavier. [Implémentation documentée](https://ui.aceternity.com/registry/focus-cards.json) |
| Uiverse, indicateurs de chargement | Les exemples conservent une emprise fixe pendant leurs rotations 3D. Lunidex garde cette stabilité avec des squelettes aux dimensions du contenu et un mouvement désactivable. [Cube rotatif](https://uiverse.io/andrew-demchenk0/new-kangaroo-60) · [Cubes empilés](https://uiverse.io/gsperandio/shaggy-kangaroo-12) |
| [UNCUT.wtf, Uncut Sans](https://uncut.wtf/sans-serif/uncut-sans/) | Lettre de titrage éditorial. Uncut Sans gras est utilisé dans le titre principal de l'accueil en écriture latine, avec la police Nunito pour les scripts CJK |

Les structures de navigation, filtres, cartes, états vides, chargements et effets de survol sont adaptés dans le système Lunidex existant. Aucun code de composant tiers ni service payant n'est ajouté au projet. Les aperçus VantaUI servent de référence visuelle uniquement.

## Licences et typographie

Uncut Sans est disponible sous SIL Open Font License 1.1. Le fichier de licence est livré avec la police dans `src/lib/fonts/OFL.txt`. La police locale est optionnelle et n'est pas préchargée. Le titre d'accueil revient à la pile existante pour les locales japonaise, coréenne et chinoise. [Licence de la fonte et variantes web](https://github.com/kaspernordkvist/uncut_sans/blob/main/LICENSE.txt)

Uiverse indique que ses éléments sont publiés sous licence MIT et autorisent un usage commercial. Aucun extrait Uiverse n'est incorporé ici. [Licence et catalogue Uiverse](https://uiverse.io/loaders)

ReUI publie également ses composants sous licence MIT. Les références dont la licence ne permet pas la réutilisation servent de sources visuelles. [Licence MIT de ReUI](https://github.com/keenthemes/reui/blob/main/LICENSE.md)
