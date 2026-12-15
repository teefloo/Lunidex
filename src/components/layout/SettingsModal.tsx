'use client';

import { usePrimeDexStore } from '@/store/primedex';
import { Volume2, VolumeX, Sun, Moon, Monitor, Globe, Film, Coins } from 'lucide-react';
import { DataExportImport } from '@/components/layout/DataExportImport';
import { useTranslation } from '@/lib/i18n';
import { useChangeLanguage } from '@/hooks/useChangeLanguage';
import { useLanguageSelection } from '@/hooks/useLocaleHref';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export default function SettingsModal() {
  const isSettingsOpen = usePrimeDexStore(s => s.isSettingsOpen);
  const toggleSettings = usePrimeDexStore(s => s.toggleSettings);
  const soundEnabled = usePrimeDexStore(s => s.soundEnabled);
  const toggleSound = usePrimeDexStore(s => s.toggleSound);
  const animatedSprites = usePrimeDexStore(s => s.animatedSprites);
  const toggleAnimatedSprites = usePrimeDexStore(s => s.toggleAnimatedSprites);
  const theme = usePrimeDexStore(s => s.theme);
  const setTheme = usePrimeDexStore(s => s.setTheme);
  const tcgDisplayCurrency = usePrimeDexStore(s => s.tcgDisplayCurrency);
  const setTCGDisplayCurrency = usePrimeDexStore(s => s.setTCGDisplayCurrency);
  const language = useLanguageSelection();
  const { t } = useTranslation();
  const changeLanguage = useChangeLanguage();

  const themeOptions = [
    { value: 'light' as const, label: t('settings.light'), icon: Sun },
    { value: 'dark' as const, label: t('settings.dark'), icon: Moon },
    { value: 'system' as const, label: t('settings.system'), icon: Monitor },
  ];

  const handleLanguageChange = (code: string) => {
    changeLanguage(code);
  };

  const languageOptions = [
    { code: 'auto', name: t('languages.auto'), flag: '🌐' },
    { code: 'en', name: t('languages.en'), flag: '🇺🇸' },
    { code: 'fr', name: t('languages.fr'), flag: '🇫🇷' },
    { code: 'de', name: t('languages.de'), flag: '🇩🇪' },
    { code: 'es', name: t('languages.es'), flag: '🇪🇸' },
    { code: 'it', name: t('languages.it'), flag: '🇮🇹' },
    { code: 'ja', name: t('languages.ja'), flag: '🇯🇵' },
    { code: 'ko', name: t('languages.ko'), flag: '🇰🇷' },
    { code: 'zh', name: t('languages.zh'), flag: '🇨🇳' },
  ];

  const currencyOptions = [
    { value: 'EUR' as const, label: t('settings.currency_eur', { defaultValue: 'Euro (EUR)' }) },
    { value: 'USD' as const, label: t('settings.currency_usd', { defaultValue: 'US dollar (USD)' }) },
  ];

  return (
    <Dialog
      open={isSettingsOpen}
      onOpenChange={(open) => {
        if (!open && isSettingsOpen) toggleSettings();
      }}
    >
      <DialogContent className="max-w-md rounded-xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:p-6">
        <DialogHeader className="mb-5 border-b border-border pb-3">
          <DialogTitle className="text-lg font-semibold tracking-tight text-foreground">{t('settings.title')}</DialogTitle>
          <DialogDescription className="sr-only">{t('settings.title')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          {/* Preferences group: Sound & Animated Sprites */}
          <div className="divide-y divide-border/60 rounded-xl border border-border bg-secondary/30">
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                {soundEnabled ? (
                  <Volume2 className="h-4 w-4 shrink-0 text-foreground" aria-hidden="true" />
                ) : (
                  <VolumeX className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                )}
                <span className="text-sm font-medium text-foreground">{t('settings.sound')}</span>
              </div>
              <button
                type="button"
                onClick={toggleSound}
                className="touch-target flex min-h-11 w-12 shrink-0 items-center justify-center rounded-lg border-transparent bg-transparent p-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                aria-label={soundEnabled ? t('settings.sound_disable') : t('settings.sound_enable')}
                role="switch"
                aria-checked={soundEnabled}
              >
                <span className={`relative block h-6 w-11 rounded-full transition-colors duration-200 ${soundEnabled ? 'bg-primary' : 'bg-muted'}`}>
                  <span className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-background shadow-sm transition-transform duration-200 ${soundEnabled ? 'translate-x-5' : ''}`} />
                </span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <Film className={`h-4 w-4 shrink-0 ${animatedSprites ? 'text-foreground' : 'text-muted-foreground'}`} aria-hidden="true" />
                <div className="flex min-w-0 flex-col">
                  <span className="text-sm font-medium text-foreground">{t('settings.animated_sprites')}</span>
                  <span className="text-xs text-muted-foreground">{t('settings.animated_sprites_desc')}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={toggleAnimatedSprites}
                className="touch-target flex min-h-11 w-12 shrink-0 items-center justify-center rounded-lg border-transparent bg-transparent p-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                aria-label={animatedSprites ? t('settings.animated_sprites_disable') : t('settings.animated_sprites_enable')}
                role="switch"
                aria-checked={animatedSprites}
              >
                <span className={`relative block h-6 w-11 rounded-full transition-colors duration-200 ${animatedSprites ? 'bg-primary' : 'bg-muted'}`}>
                  <span className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-background shadow-sm transition-transform duration-200 ${animatedSprites ? 'translate-x-5' : ''}`} />
                </span>
              </button>
            </div>
          </div>

          {/* Theme Selector */}
          <div className="space-y-2">
            <div className="flex items-center gap-2 px-1">
              <Monitor className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <span className="text-sm font-medium text-foreground">{t('settings.theme')}</span>
            </div>
            <div className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-secondary/40 p-1">
              {themeOptions.map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setTheme(value)}
                  className={`touch-target flex min-h-11 flex-col items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium transition-[color,background-color,box-shadow] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
                    theme === value
                      ? 'bg-card text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                  aria-pressed={theme === value}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* TCG Currency Selector */}
          <div className="space-y-2">
            <div className="flex items-center gap-2 px-1">
              <Coins className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <div className="flex flex-col">
                <span className="text-sm font-medium text-foreground">{t('settings.currency')}</span>
                <span className="text-xs text-muted-foreground">{t('settings.currency_desc')}</span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-secondary/40 p-1">
              {currencyOptions.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setTCGDisplayCurrency(value)}
                  className={`touch-target flex min-h-11 items-center justify-center rounded-lg px-2 py-2 text-xs font-medium transition-[color,background-color,box-shadow] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
                    tcgDisplayCurrency === value
                      ? 'bg-card text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                  aria-pressed={tcgDisplayCurrency === value}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Language Selector */}
          <div className="space-y-2">
            <div className="flex items-center gap-2 px-1">
              <Globe className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <span className="text-sm font-medium text-foreground">{t('settings.language')}</span>
            </div>
            <div className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-secondary/40 p-1">
              {languageOptions.map((lang) => (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => handleLanguageChange(lang.code)}
                  className={`touch-target flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium transition-[color,background-color,box-shadow] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
                    language === lang.code
                      ? 'bg-card text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                  title={lang.name}
                  aria-label={t('settings.language_option', { language: lang.name })}
                  aria-pressed={language === lang.code}
                >
                  <span className="text-sm leading-none">{lang.flag}</span>
                  <span className="uppercase">{lang.code === 'auto' ? t('settings.auto') : lang.code}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Data Export & Import */}
          <DataExportImport />

          <div className="border-t border-border/70 pt-4 text-center">
            <p className="text-xs text-muted-foreground">
              {t('settings.version')}
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
