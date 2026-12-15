export type ThemePreference = 'light' | 'dark' | 'system';

export const THEME_STORAGE_KEY = 'primedex-theme';
export const THEME_COOKIE_NAME = 'primedex-theme';

const THEME_COOKIE_MAX_AGE = 31536000;

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function resolveThemeIsDark(theme: ThemePreference, prefersDark: boolean): boolean {
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  return prefersDark;
}

export function persistThemePreference(theme: ThemePreference): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage write errors in restricted browsing contexts.
  }

  try {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${THEME_COOKIE_NAME}=${theme}; path=/; max-age=${THEME_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
  } catch {
    // Ignore cookie write errors in restricted browsing contexts.
  }
}

export function applyThemeToDocument(theme: ThemePreference): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return resolveThemeIsDark(theme, false);
  }

  const prefersDark = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false;
  const isDark = resolveThemeIsDark(theme, prefersDark);
  const root = document.documentElement;

  root.classList.toggle('dark', isDark);
  root.style.colorScheme = isDark ? 'dark' : 'light';

  return isDark;
}

export const THEME_INIT_SCRIPT = `(function(){try{var k='${THEME_STORAGE_KEY}';var v;try{v=localStorage.getItem(k)}catch(e){}if(v!=='light'&&v!=='dark'&&v!=='system'){var m=document.cookie.match(/(?:^|;\\s*)${THEME_COOKIE_NAME}=([^;]+)/);v=m?m[1]:'system'}if(v!=='light'&&v!=='dark'&&v!=='system')v='system';var d=v==='dark'||(v==='system'&&!!(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches));var r=document.documentElement;r.classList.toggle('dark',d);r.style.colorScheme=d?'dark':'light';r.dataset.themeReady='true'}catch(e){}})();`;
