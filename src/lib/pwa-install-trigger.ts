export type InstallPromptMode = "android" | "ios-safari" | "ios-browser";

export type NavigatorPlatform = Pick<Navigator, "userAgent" | "platform" | "maxTouchPoints">;

type KeyValueStorage = Pick<Storage, "getItem" | "setItem">;

const VISITED_KEY = "primedex-pwa-visited";
const ENGAGED_KEY = "primedex-pwa-engaged";

export const PWA_INSTALL_ENGAGEMENT_EVENT = "primedex:pwa-install-eligible";
export const PWA_INSTALL_OPEN_EVENT = "primedex:open-install-prompt";

export function detectInstallPromptMode(
  navigatorValue: NavigatorPlatform,
  isStandalone: boolean,
): InstallPromptMode | null {
  if (isStandalone) return null;

  const userAgent = navigatorValue.userAgent;
  const isIos = /iPad|iPhone|iPod/i.test(userAgent)
    || (navigatorValue.platform === "MacIntel" && navigatorValue.maxTouchPoints > 1);

  if (!isIos) return null;

  const isSafari = /Safari/i.test(userAgent)
    && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA/i.test(userAgent);

  return isSafari ? "ios-safari" : "ios-browser";
}

export function isStandaloneDisplayMode(): boolean {
  if (typeof window === "undefined") return false;

  const mediaQuery = window.matchMedia?.("(display-mode: standalone)").matches ?? false;
  const navigatorWithStandalone = navigator as Navigator & { standalone?: boolean };
  return mediaQuery || navigatorWithStandalone.standalone === true;
}

function safeStorage(name: "localStorage" | "sessionStorage"): KeyValueStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window[name];
  } catch {
    return null;
  }
}

export function registerPwaInstallVisit(storage: KeyValueStorage | null = safeStorage("localStorage")): boolean {
  if (!storage) return false;
  try {
    const hasVisitedBefore = storage.getItem(VISITED_KEY) === "1";
    storage.setItem(VISITED_KEY, "1");
    return hasVisitedBefore;
  } catch {
    return false;
  }
}

export function hasVisitedPwaInstallBefore(storage: KeyValueStorage | null = safeStorage("localStorage")): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(VISITED_KEY) === "1";
  } catch {
    return false;
  }
}

export function hasPwaInstallEngagement(storage: KeyValueStorage | null = safeStorage("sessionStorage")): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(ENGAGED_KEY) === "1";
  } catch {
    return false;
  }
}

export function markPwaInstallEngagement(storage: KeyValueStorage | null = safeStorage("sessionStorage")): void {
  if (storage) {
    try {
      storage.setItem(ENGAGED_KEY, "1");
    } catch {
      // The event still lets a mounted prompt react when storage is unavailable.
    }
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(PWA_INSTALL_ENGAGEMENT_EVENT));
  }
}
