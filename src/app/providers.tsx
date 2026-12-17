'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, useEffect, useLayoutEffect, useRef, useContext, useMemo, type ReactNode } from 'react';
import { MotionConfigContext } from 'framer-motion';
import { usePrimeDexStore } from '@/store/primedex';
import { I18nextProvider } from 'react-i18next';
import type { ResourceLanguage } from 'i18next';
import type { i18n as I18nInstance } from 'i18next';
import {
  createClientI18n,
  isLanguageBundlePartial,
  loadLanguage,
  persistLanguageCookie,
} from '@/lib/i18n';
import type { SupportedLanguage } from '@/lib/languages';
import { AuthProvider } from '@/lib/auth/AuthProvider';
import dynamic from 'next/dynamic';
import { useClientLanguage } from '@/hooks/useLocaleHref';
import { IdleClientServices } from '@/components/IdleClientServices';
import { SyncAuthPrompt } from '@/components/auth/SyncAuthPrompt';
import { ClientLanguageProvider } from '@/lib/client-language';
import { createObservedMutationCache, createObservedQueryCache } from '@/lib/query-observability';
import { scheduleIdleTask } from '@/lib/idle-scheduler';
import { applyThemeToDocument, persistThemePreference } from '@/lib/theme';

const SettingsModal = dynamic(() => import('@/components/layout/SettingsModal'), { ssr: false });
const CommandPalette = dynamic(() => import('@/components/command/CommandPalette').then(m => ({ default: m.CommandPalette })), { ssr: false });

function MotionConfigBoundary({ children }: { children: ReactNode }) {
  const parentConfig = useContext(MotionConfigContext);
  const config = useMemo(() => ({ ...parentConfig, reducedMotion: 'user' as const }), [parentConfig]);
  // This public context is small and tree-shakable. Keep its boundary stable:
  // adding a dynamically loaded wrapper remounts auth, routes and local state.
  return <MotionConfigContext.Provider value={config}>{children}</MotionConfigContext.Provider>;
}

function DeferredOverlays() {
  const isSettingsOpen = usePrimeDexStore((state) => state.isSettingsOpen);
  const [commandPaletteRequested, setCommandPaletteRequested] = useState(false);

  useEffect(() => {
    const requestCommandPalette = () => setCommandPaletteRequested(true);
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        requestCommandPalette();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('primedex:open-command-palette', requestCommandPalette);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('primedex:open-command-palette', requestCommandPalette);
    };
  }, []);

  return (
    <>
      {commandPaletteRequested && <CommandPalette initialOpen />}
      {isSettingsOpen && <SettingsModal />}
    </>
  );
}


interface ThemeProviderProps {
  children: ReactNode;
  translationInstance: I18nInstance;
}

function ThemeProvider({ children, translationInstance }: ThemeProviderProps) {
  const theme = usePrimeDexStore(s => s.theme);
  const setSystemLanguage = usePrimeDexStore(s => s.setSystemLanguage);
  const systemLanguage = usePrimeDexStore(s => s.systemLanguage);
  const _hasHydrated = usePrimeDexStore(s => s._hasHydrated);
  const routeLanguage = useClientLanguage();
  const langDetectedRef = useRef(false);

  useEffect(() => {
    if (!_hasHydrated) return;

    // Detect system language (once only)
    if (!langDetectedRef.current && navigator.language) {
      langDetectedRef.current = true;
      const baseLang = navigator.language.split('-')[0];
      if (baseLang !== systemLanguage) {
        setSystemLanguage(baseLang);
      }
    }
  }, [setSystemLanguage, _hasHydrated, systemLanguage]);

  useLayoutEffect(() => {
    if (!_hasHydrated) return;

    persistThemePreference(theme);
    applyThemeToDocument(theme);

    if (theme !== 'system' || typeof window.matchMedia !== 'function') {
      return;
    }

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = (event: MediaQueryListEvent) => {
      const root = document.documentElement;
      root.classList.toggle('dark', event.matches);
      root.style.colorScheme = event.matches ? 'dark' : 'light';
    };

    mediaQuery.addEventListener('change', listener);
    return () => mediaQuery.removeEventListener('change', listener);
  }, [theme, _hasHydrated]);

  useLayoutEffect(() => {
    if (
      translationInstance.hasResourceBundle(routeLanguage, 'translation')
      && !isLanguageBundlePartial(translationInstance, routeLanguage)
    ) {
      if (translationInstance.resolvedLanguage !== routeLanguage) {
        void translationInstance.changeLanguage(routeLanguage);
      }
      return;
    }

    if (isLanguageBundlePartial(translationInstance, routeLanguage)) return;

    let active = true;

    void loadLanguage(translationInstance, routeLanguage).then(() => {
      if (!active || translationInstance.resolvedLanguage === routeLanguage) return;
      void translationInstance.changeLanguage(routeLanguage);
    });

    return () => {
      active = false;
    };
  }, [routeLanguage, translationInstance]);

  useEffect(() => {
    if (!_hasHydrated) return;

    document.documentElement.lang = routeLanguage;
    persistLanguageCookie(routeLanguage);

    const selectedLanguage = usePrimeDexStore.getState().language;
    if (selectedLanguage !== 'auto' && selectedLanguage !== routeLanguage) {
      usePrimeDexStore.getState().setLanguage(routeLanguage);
    }
  }, [routeLanguage, _hasHydrated]);

  return <>{children}</>;
}

interface ProvidersProps {
  children: ReactNode;
  initialLanguage: SupportedLanguage;
  initialTranslations: ResourceLanguage;
  initialTranslationsPartial?: boolean;
  deferFullTranslationsUntilIdle?: boolean;
}

const BROWSER_QUERY_GC_TIME_MS = 60 * 60 * 1_000;

// A finite SSR gcTime keeps each request's QueryClient alive via its timer;
// retain TanStack's Infinity default on the server and one hour in browsers.
export function queryGcTimeForRuntime(isServer: boolean): number {
  return isServer ? Infinity : BROWSER_QUERY_GC_TIME_MS;
}

function DeferredInitialLanguageBundle({
  enabled,
  language,
  translationInstance,
}: {
  enabled: boolean;
  language: SupportedLanguage;
  translationInstance: I18nInstance;
}) {
  useEffect(() => {
    if (!enabled) return;

    return scheduleIdleTask(() => {
      void loadLanguage(translationInstance, language);
    }, undefined, { minDelayMs: 6_000 });
  }, [enabled, language, translationInstance]);

  return null;
}

export default function Providers({
  children,
  initialLanguage,
  initialTranslations,
  initialTranslationsPartial = false,
  deferFullTranslationsUntilIdle = true,
}: ProvidersProps) {
  const [translationInstance] = useState(() => createClientI18n(
    initialLanguage,
    initialTranslations,
    { initialTranslationsPartial },
  ));
  const [queryClient] = useState(() => new QueryClient({
    queryCache: createObservedQueryCache(),
    mutationCache: createObservedMutationCache(),
    defaultOptions: {
      queries: {
        staleTime: 10 * 60 * 1000,
        gcTime: queryGcTimeForRuntime(typeof window === 'undefined'),
        retry: 1,
        refetchOnWindowFocus: false,
        // Respect each query's staleTime on reconnect. Re-fetching fresh data
        // on every network transition creates avoidable API/function traffic.
        refetchOnReconnect: true,
      },
    },
  }));

  return (
    <QueryClientProvider client={queryClient}>
      <ClientLanguageProvider initialLanguage={initialLanguage}>
        <I18nextProvider i18n={translationInstance}>
          <MotionConfigBoundary>
            <AuthProvider>
              <SyncAuthPrompt />
              <ThemeProvider translationInstance={translationInstance}>
                <DeferredInitialLanguageBundle
                  enabled={initialTranslationsPartial && deferFullTranslationsUntilIdle}
                  language={initialLanguage}
                  translationInstance={translationInstance}
                />
                {children}
                <IdleClientServices />
                <DeferredOverlays />
              </ThemeProvider>
            </AuthProvider>
          </MotionConfigBoundary>
        </I18nextProvider>
      </ClientLanguageProvider>
    </QueryClientProvider>
  );
}
