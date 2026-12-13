export interface RarityTone {
  bg: string;
  text: string;
  border: string;
}

export const DEFAULT_RARITY_TONE: RarityTone = {
  bg: 'bg-muted/95 dark:bg-card/95',
  text: 'text-foreground',
  border: 'border-border',
};

export const RARITY_TONES: Record<string, RarityTone> = {
  common: {
    bg: 'bg-gray-100/95 dark:bg-gray-950/90',
    text: 'text-gray-800 dark:text-gray-300',
    border: 'border-gray-300 dark:border-gray-400/25',
  },
  uncommon: {
    bg: 'bg-green-50/95 dark:bg-green-950/90',
    text: 'text-green-800 dark:text-green-300',
    border: 'border-green-300 dark:border-green-400/25',
  },
  rare: {
    bg: 'bg-blue-50/95 dark:bg-blue-950/90',
    text: 'text-blue-800 dark:text-blue-300',
    border: 'border-blue-300 dark:border-blue-400/25',
  },
  promo: {
    bg: 'bg-pink-50/95 dark:bg-pink-950/90',
    text: 'text-pink-800 dark:text-pink-300',
    border: 'border-pink-300 dark:border-pink-400/25',
  },
  hyperrare: {
    bg: 'bg-amber-50/95 dark:bg-amber-950/90',
    text: 'text-amber-800 dark:text-amber-300',
    border: 'border-amber-300 dark:border-amber-400/30',
  },
  secretrare: {
    bg: 'bg-rose-50/95 dark:bg-rose-950/90',
    text: 'text-rose-800 dark:text-rose-300',
    border: 'border-rose-300 dark:border-rose-400/30',
  },
  specialillustrationrare: {
    bg: 'bg-violet-50/95 dark:bg-violet-950/90',
    text: 'text-violet-800 dark:text-violet-300',
    border: 'border-violet-300 dark:border-violet-400/30',
  },
  ultrarare: {
    bg: 'bg-violet-50/95 dark:bg-violet-950/90',
    text: 'text-violet-800 dark:text-violet-300',
    border: 'border-violet-300 dark:border-violet-400/25',
  },
  illustrationrare: {
    bg: 'bg-indigo-50/95 dark:bg-indigo-950/90',
    text: 'text-indigo-800 dark:text-indigo-300',
    border: 'border-indigo-300 dark:border-indigo-400/25',
  },
  doublerare: {
    bg: 'bg-blue-50/95 dark:bg-blue-950/90',
    text: 'text-blue-800 dark:text-blue-300',
    border: 'border-blue-300 dark:border-blue-400/25',
  },
  rareholo: {
    bg: 'bg-yellow-50/95 dark:bg-yellow-950/90',
    text: 'text-yellow-800 dark:text-yellow-300',
    border: 'border-yellow-300 dark:border-yellow-400/25',
  },
  rarehologx: {
    bg: 'bg-red-50/95 dark:bg-red-950/90',
    text: 'text-red-800 dark:text-red-300',
    border: 'border-red-300 dark:border-red-400/25',
  },
  rareholov: {
    bg: 'bg-red-50/95 dark:bg-red-950/90',
    text: 'text-red-800 dark:text-red-300',
    border: 'border-red-300 dark:border-red-400/25',
  },
  rareholovmax: {
    bg: 'bg-orange-50/95 dark:bg-orange-950/90',
    text: 'text-orange-800 dark:text-orange-300',
    border: 'border-orange-300 dark:border-orange-400/30',
  },
  rareholovstar: {
    bg: 'bg-amber-50/95 dark:bg-amber-950/90',
    text: 'text-amber-800 dark:text-amber-300',
    border: 'border-amber-300 dark:border-amber-400/25',
  },
  rarerainbow: {
    bg: 'bg-fuchsia-50/95 dark:bg-fuchsia-950/90',
    text: 'text-fuchsia-800 dark:text-fuchsia-300',
    border: 'border-fuchsia-300 dark:border-fuchsia-400/25',
  },
  raresecret: {
    bg: 'bg-rose-50/95 dark:bg-rose-950/90',
    text: 'text-rose-800 dark:text-rose-300',
    border: 'border-rose-300 dark:border-rose-400/25',
  },
  amazingrare: {
    bg: 'bg-cyan-50/95 dark:bg-cyan-950/90',
    text: 'text-cyan-800 dark:text-cyan-300',
    border: 'border-cyan-300 dark:border-cyan-400/25',
  },
  radiantrare: {
    bg: 'bg-orange-50/95 dark:bg-orange-950/90',
    text: 'text-orange-800 dark:text-orange-300',
    border: 'border-orange-300 dark:border-orange-400/25',
  },
  trainergallery: {
    bg: 'bg-green-50/95 dark:bg-green-950/90',
    text: 'text-green-800 dark:text-green-300',
    border: 'border-green-300 dark:border-green-400/25',
  },
  reverseholo: {
    bg: 'bg-gray-100/95 dark:bg-gray-900/90',
    text: 'text-gray-800 dark:text-gray-200',
    border: 'border-gray-300 dark:border-gray-400/25',
  },
};
