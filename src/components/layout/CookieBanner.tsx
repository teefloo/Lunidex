'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { Cookie } from 'lucide-react';

import { useTranslation } from '@/lib/i18n';
import { isSupportedLanguage, type SupportedLanguage } from '@/lib/languages';
import { Button } from '@/components/ui/button';
import { getProductConsent, setProductConsent, type ProductConsent } from '@/lib/product-measurement';
import {
  PRODUCT_CONSENT_POLICY_VERSION,
  PRODUCT_CONSENT_VERSION,
  getProductMeasurementConsentFromCookie,
  type ProductMeasurementConsent,
} from '@/lib/posthog-consent';

const STORAGE_KEY = 'primedex-cookie-consent';

const preferenceLabels: Record<SupportedLanguage, { audience: string; product: string; save: string; customize: string }> = {
  en: { audience: 'Performance measurement (Sentry)', product: 'Product measurement (Lunidex server, PostHog)', save: 'Save my choices', customize: 'Customize' },
  fr: { audience: 'Mesure des performances (Sentry)', product: 'Mesure produit (serveur Lunidex, PostHog)', save: 'Enregistrer mes choix', customize: 'Personnaliser' },
  es: { audience: 'Medición del rendimiento (Sentry)', product: 'Medición del producto (servidor de Lunidex, PostHog)', save: 'Guardar mis elecciones', customize: 'Personalizar' },
  de: { audience: 'Leistungsmessung (Sentry)', product: 'Produktmessung (Lunidex-Server, PostHog)', save: 'Meine Auswahl speichern', customize: 'Anpassen' },
  it: { audience: 'Misurazione delle prestazioni (Sentry)', product: 'Misurazione del prodotto (server Lunidex, PostHog)', save: 'Salva le mie scelte', customize: 'Personalizza' },
  ja: { audience: 'パフォーマンス測定（Sentry）', product: '製品利用状況の測定（Lunidex サーバー、PostHog）', save: '選択を保存', customize: 'カスタマイズ' },
  ko: { audience: '성능 측정 (Sentry)', product: '제품 측정 (Lunidex 서버, PostHog)', save: '선택 저장', customize: '맞춤 설정' },
  zh: { audience: '性能测量（Sentry）', product: '产品使用情况测量（Lunidex 服务端、PostHog）', save: '保存我的选择', customize: '自定义' },
};

function readStoredConsent(): ProductConsent | null {
  if (typeof window === 'undefined') return null;
  try {
    const legacy = window.localStorage.getItem(STORAGE_KEY);
    if (legacy === 'accepted' || legacy === 'rejected' || legacy === 'custom') return null;
    const value = getProductConsent();
    if (value.productMeasurement !== 'unset' || value.audiencePerformance !== 'unset') return value;
  } catch {
    // localStorage may be unavailable (private mode, quota, etc.)
  }
  return null;
}

function writeStoredConsent(consent: ProductConsent): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    setProductConsent(consent);
  } catch {
    // ignore — see above
  }
}

function subscribeToConsent(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('primedex-consent-changed', listener);
  return () => window.removeEventListener('primedex-consent-changed', listener);
}

function subscribeToNothing(): () => void {
  return () => {};
}

type BannerDisplayState = 'visible' | 'reserved' | 'hidden';

function getCurrentDisplayState(
  initialProductMeasurementConsent?: ProductMeasurementConsent,
): BannerDisplayState {
  if (typeof window === 'undefined') {
    return initialProductMeasurementConsent === 'unset' ? 'visible' : 'hidden';
  }

  const cookieConsent = getProductMeasurementConsentFromCookie(document.cookie);
  if (cookieConsent !== 'unset') return 'hidden';
  if (initialProductMeasurementConsent !== undefined && initialProductMeasurementConsent !== 'unset') return 'hidden';

  if (readStoredConsent()) {
    return initialProductMeasurementConsent === 'unset' ? 'reserved' : 'hidden';
  }

  return 'visible';
}

function getServerDisplayState(
  initialProductMeasurementConsent?: ProductMeasurementConsent,
): BannerDisplayState {
  return initialProductMeasurementConsent === 'unset' ? 'visible' : 'hidden';
}

function getHydrationSnapshot(): boolean {
  return true;
}

function getServerHydrationSnapshot(): boolean {
  return false;
}

function getCurrentLanguage(language: string): SupportedLanguage {
  const candidate = language.split('-')[0];
  return isSupportedLanguage(candidate) ? candidate : 'en';
}

export default function CookieBanner({
  initialProductMeasurementConsent,
}: {
  initialProductMeasurementConsent?: ProductMeasurementConsent;
}) {
  const { t, i18n } = useTranslation();
  const language = getCurrentLanguage(i18n.resolvedLanguage ?? i18n.language ?? 'en');
  const [customizing, setCustomizing] = useState(false);
  const [audiencePerformance, setAudiencePerformance] = useState(false);
  const [productMeasurement, setProductMeasurement] = useState(false);
  const [forceVisible, setForceVisible] = useState(false);
  const displayState = useSyncExternalStore(
    subscribeToConsent,
    () => getCurrentDisplayState(initialProductMeasurementConsent),
    () => getServerDisplayState(initialProductMeasurementConsent),
  );
  const visible = displayState === 'visible' || forceVisible;
  const reserveServerLayout = displayState === 'reserved' && !forceVisible;
  const openerRef = useRef<HTMLElement | null>(null);
  const firstPreferenceRef = useRef<HTMLInputElement | null>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  const isHydrated = useSyncExternalStore(
    subscribeToNothing,
    getHydrationSnapshot,
    getServerHydrationSnapshot,
  );

  useEffect(() => {
    const syncSavedPreferences = () => {
      const storedConsent = readStoredConsent();
      if (!storedConsent) return;
      setAudiencePerformance(storedConsent.audiencePerformance === 'granted');
      setProductMeasurement(storedConsent.productMeasurement === 'granted');
    };
    syncSavedPreferences();
    window.addEventListener('primedex-consent-changed', syncSavedPreferences);
    return () => window.removeEventListener('primedex-consent-changed', syncSavedPreferences);
  }, []);

  useEffect(() => {
    const banner = bannerRef.current;
    const root = document.documentElement;
    if (!visible || !banner) {
      root.style.removeProperty('--cookie-consent-banner-height');
      return;
    }

    const updateHeight = () => {
      root.style.setProperty('--cookie-consent-banner-height', `${banner.getBoundingClientRect().height}px`);
    };

    updateHeight();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateHeight);
    observer?.observe(banner);
    if (!observer) window.addEventListener('resize', updateHeight);

    return () => {
      observer?.disconnect();
      if (!observer) window.removeEventListener('resize', updateHeight);
      root.style.removeProperty('--cookie-consent-banner-height');
    };
  }, [customizing, visible]);

  useEffect(() => {
    const openPreferences = (event: Event) => {
      openerRef.current = (event as CustomEvent<{ opener?: HTMLElement }>).detail?.opener ?? null;
      setForceVisible(true);
      setCustomizing(true);
    };
    window.addEventListener('primedex-open-consent-preferences', openPreferences);
    return () => window.removeEventListener('primedex-open-consent-preferences', openPreferences);
  }, []);

  useEffect(() => {
    if (visible && customizing) firstPreferenceRef.current?.focus();
  }, [customizing, visible]);

  const restoreFocus = () => window.setTimeout(() => openerRef.current?.focus(), 0);

  const save = (audience: boolean, product: boolean) => {
    writeStoredConsent({ version: PRODUCT_CONSENT_VERSION, policyVersion: PRODUCT_CONSENT_POLICY_VERSION, chosenAt: new Date().toISOString(), audiencePerformance: audience ? 'granted' : 'denied', productMeasurement: product ? 'granted' : 'denied' });
    setForceVisible(false);
    restoreFocus();
  };
  const handleAccept = () => save(true, true);

  const handleReject = () => {
    save(false, false);
  };

  if (!visible && !reserveServerLayout) {
    return null;
  }

  const cookiesHref = `/${language}/cookies`;
  const labels = preferenceLabels[language];

  return (
    <div
      aria-label={visible ? 'Cookie consent' : undefined}
      aria-labelledby={visible ? 'cookie-consent-title' : undefined}
      aria-describedby={visible ? 'cookie-consent-description cookie-consent-disclaimer' : undefined}
      aria-hidden={reserveServerLayout || undefined}
      role={visible ? 'region' : undefined}
      className={`cookie-consent-banner${initialProductMeasurementConsent === undefined ? '' : ' cookie-consent-banner--ssr'}${reserveServerLayout ? ' cookie-consent-banner--reserved' : ''} pointer-events-none fixed left-[max(0.5rem,env(safe-area-inset-left))] right-[max(0.5rem,env(safe-area-inset-right))] z-50 sm:left-[max(1.5rem,env(safe-area-inset-left))] sm:right-[max(1.5rem,env(safe-area-inset-right))]`}
      ref={bannerRef}
    >
      {visible && <div className="glass-panel pointer-events-auto mx-auto max-h-[min(15rem,calc(100dvh-var(--app-bottom-nav-height,0px)-var(--app-site-header-height,4rem)-1rem))] w-full max-w-xl overflow-y-auto p-2.5 sm:max-h-none sm:overflow-visible sm:p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-primary/30 bg-primary/10 text-primary sm:h-8 sm:w-8"
                aria-hidden="true"
              >
                <Cookie className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </span>
              <h2 id="cookie-consent-title" className="font-display text-xs font-semibold leading-tight tracking-tight text-foreground sm:text-base">
                {t('legal.banner.title')}
              </h2>
            </div>
            <Link
              href={cookiesHref}
              className="touch-target inline-flex shrink-0 items-center rounded-sm px-1 text-[0.6875rem] font-semibold text-primary underline underline-offset-2 outline-none transition-colors hover:text-primary/80 focus-visible:ring-2 focus-visible:ring-ring/40 sm:text-xs"
            >
              {t('legal.banner.policy_link')}
            </Link>
          </div>
          <p id="cookie-consent-description" className="mt-1 text-[0.7rem] leading-[1.35] text-muted-foreground sm:mt-1.5 sm:text-[0.8125rem] sm:leading-relaxed">
            {t('legal.banner.description')}
          </p>
          <p id="cookie-consent-disclaimer" className="mt-1 text-[0.6875rem] leading-[1.35] text-muted-foreground sm:mt-1.5 sm:text-xs sm:leading-relaxed">
            {t('legal.banner.disclaimer')}
          </p>
        </div>

        {customizing && (
          <fieldset className="mt-2.5 space-y-2.5 rounded-sm border border-border/40 p-2.5 sm:mt-4 sm:space-y-3 sm:p-3">
            <legend className="px-1 text-xs font-semibold sm:text-sm">{t('legal.banner.manage', { defaultValue: 'Manage preferences' })}</legend>
            <label className="flex min-h-11 items-start gap-3 text-sm">
              <input ref={firstPreferenceRef} type="checkbox" checked={audiencePerformance} onChange={(event) => setAudiencePerformance(event.target.checked)} />
              <span>{labels.audience}</span>
            </label>
            <label className="flex min-h-11 items-start gap-3 text-sm">
              <input type="checkbox" checked={productMeasurement} onChange={(event) => setProductMeasurement(event.target.checked)} />
              <span>{labels.product}</span>
            </label>
            <Button type="button" size="touch" disabled={!isHydrated} onClick={() => save(audiencePerformance, productMeasurement)}>{labels.save}</Button>
          </fieldset>
        )}
        <div className="mt-2 grid grid-cols-3 gap-1.5 sm:mt-4 sm:flex sm:items-center sm:justify-end sm:gap-2.5">
          <Button type="button" variant="default" size="touch" disabled={!isHydrated} className="w-full min-w-0 px-1.5 text-[0.6875rem] leading-tight whitespace-normal sm:w-auto sm:px-4 sm:text-sm sm:whitespace-nowrap" onClick={handleReject}>
            {t('legal.banner.reject', { defaultValue: 'Reject all' })}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="touch"
            disabled={!isHydrated}
            aria-expanded={customizing}
            className="w-full min-w-0 px-1.5 text-[0.6875rem] leading-tight whitespace-normal sm:w-auto sm:px-4 sm:text-sm sm:whitespace-nowrap"
            onClick={() => setCustomizing((current) => !current)}
          >
            {labels.customize}
          </Button>
          <Button type="button" variant="default" size="touch" disabled={!isHydrated} className="w-full min-w-0 px-1.5 text-[0.6875rem] leading-tight whitespace-normal sm:w-auto sm:px-4 sm:text-sm sm:whitespace-nowrap" onClick={handleAccept}>
            {t('legal.banner.accept', { defaultValue: 'Accept all' })}
          </Button>
        </div>
      </div>}
    </div>
  );
}
