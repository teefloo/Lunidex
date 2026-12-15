'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { isSupportedLanguage } from '@/lib/languages';
import { normalizeDisplayName } from '@/lib/json-ld';
import { POSTHOG_EVENTS, type PostHogEventName, type PostHogProperties } from '@/lib/posthog-events';
import { rememberProductOauth } from '@/lib/product-measurement';
import { retryAsync } from '@/lib/retry';
import { isLikelyNetworkError, reportFallback, reportSentryException } from '@/lib/sentry-observability';

export interface AppUser {
  id: string;
  email: string;
  created_at?: string;
  user_metadata: {
    name?: string;
    display_name?: string;
  };
}

export interface AppSession {
  user: AppUser;
  expires_at: number | null;
}

export interface AuthErrorLike {
  name: string;
  message: string;
}

type AuthResult = { error: AuthErrorLike | null };

interface AuthContextValue {
  enabled: boolean;
  loading: boolean;
  sessionStatus: 'checking' | 'resolved' | 'unavailable';
  retrySession: () => void;
  session: AppSession | null;
  user: AppUser | null;
  signUp: (email: string, password: string, name?: string) => Promise<AuthResult>;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  signInWithOAuth: (provider: 'google' | 'github') => Promise<AuthResult>;
  linkSocialAccount: (provider: 'google' | 'github') => Promise<AuthResult>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<AuthResult>;
  updatePassword: (password: string, resetToken?: string) => Promise<AuthResult>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthPayload {
  user?: {
    id?: unknown;
    email?: unknown;
    name?: unknown;
    createdAt?: unknown;
  };
  session?: { expiresAt?: unknown };
  url?: unknown;
  redirect?: unknown;
  error?: unknown;
  message?: unknown;
  code?: unknown;
}

interface AuthSessionResponse {
  session: AppSession | null;
  user: AppUser | null;
}

const AUTH_ACTION_TIMEOUT_MS = 15_000;
const SESSION_REQUEST_TIMEOUT_MS = 8_000;
const SESSION_RETRY_DELAY_MS = 400;
const AUTH_CHANGED_EVENT = 'primedex:auth-changed';

class SessionHttpError extends Error {
  constructor(public readonly status: number) {
    super(`Authentication session request failed (${status}).`);
    this.name = 'SessionHttpError';
  }
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

function isTransientSessionError(error: unknown): boolean {
  if (error instanceof SessionHttpError) {
    return error.status === 429 || error.status >= 500;
  }
  return isTimeoutError(error) || isLikelyNetworkError(error);
}

function classifySessionError(error: unknown): { status?: number; errorType: string } {
  if (error instanceof SessionHttpError) {
    const errorType = error.status === 429
      ? 'Http429'
      : error.status >= 500
        ? 'Http5xx'
        : `Http${error.status}`;
    return { status: error.status, errorType };
  }
  if (isTimeoutError(error)) return { errorType: 'TimeoutError' };
  if (isLikelyNetworkError(error)) return { errorType: 'NetworkError' };
  return { errorType: error instanceof Error && error.name ? error.name : 'UnknownError' };
}

type FetchSessionOutcome =
  | { kind: 'unauthenticated' }
  | { kind: 'ok'; data: AuthSessionResponse };

async function fetchSessionOnce(): Promise<FetchSessionOutcome> {
  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const request = async (): Promise<FetchSessionOutcome> => {
    const response = await fetch('/api/auth/get-session', {
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status === 401) {
        return { kind: 'unauthenticated' };
      }
      throw new SessionHttpError(response.status);
    }
    return { kind: 'ok', data: mapPayload(await readJson(response)) };
  };

  try {
    return await Promise.race([
      request(),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          controller.abort();
          const error = new Error('Authentication session request timed out.');
          error.name = 'TimeoutError';
          reject(error);
        }, SESSION_REQUEST_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

function isAuthEnabled(): boolean {
  return process.env.NEXT_PUBLIC_BETTER_AUTH_ENABLED === 'true';
}

function captureAuthPostHogEvent(event: PostHogEventName, properties: PostHogProperties): void {
  if (event === POSTHOG_EVENTS.authOauthStarted && typeof properties.method === 'string') {
    if (properties.result === 'started') rememberProductOauth(properties.method, true);
    else if (properties.result === 'error') rememberProductOauth(properties.method, false);
  }
  void import('@/lib/posthog-client')
    .then(({ capturePostHogEvent }) => capturePostHogEvent(event, properties))
    .catch(() => {
      // Optional telemetry must never change authentication behavior.
    });
}

function notifyAuthChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
}

function normalizeError(error: unknown): AuthErrorLike | null {
  if (!error) return null;
  if (error instanceof Error) {
    const name = error.name === 'AbortError' || error.name === 'TimeoutError' ? 'AuthTimeout' : error.name;
    return { name, message: error.message };
  }
  if (typeof error === 'string') return { name: 'AuthError', message: error };
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { message?: unknown; code?: unknown; status?: unknown; error?: unknown };
    if (candidate.error && candidate.error !== error) return normalizeError(candidate.error);
    if (typeof candidate.message === 'string') {
      return {
        name: typeof candidate.code === 'string' ? candidate.code : 'AuthError',
        message: candidate.message,
      };
    }
    if (typeof candidate.status === 'number' && candidate.status >= 500) {
      return { name: 'AuthUnavailable', message: 'Authentication is temporarily unavailable.' };
    }
  }
  return { name: 'AuthError', message: 'Authentication failed.' };
}

function mapPayload(payload: AuthPayload): AuthSessionResponse {
  const rawUser = payload.user;
  if (typeof rawUser?.id !== 'string' || typeof rawUser.email !== 'string') {
    return { session: null, user: null };
  }

  const name = typeof rawUser.name === 'string' ? rawUser.name.trim() : '';
  const createdAt = rawUser.createdAt instanceof Date || typeof rawUser.createdAt === 'string'
    ? new Date(rawUser.createdAt).toISOString()
    : undefined;
  const user: AppUser = {
    id: rawUser.id,
    email: rawUser.email,
    created_at: createdAt,
    user_metadata: name ? { name, display_name: name } : {},
  };
  const expiresAt = payload.session?.expiresAt;
  const expiresAtMs = expiresAt instanceof Date || typeof expiresAt === 'string'
    ? new Date(expiresAt).getTime()
    : Number.NaN;

  return {
    user,
    session: {
      user,
      expires_at: Number.isFinite(expiresAtMs) ? Math.floor(expiresAtMs / 1_000) : null,
    },
  };
}

async function readJson(response: Response): Promise<AuthPayload> {
  const body: unknown = await response.json().catch(() => null);
  return typeof body === 'object' && body !== null ? body as AuthPayload : {};
}

async function postAuth(path: string, body: Record<string, string | undefined>): Promise<{ response: Response; payload: AuthPayload }> {
  const response = await fetch(`/api/auth/${path}`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(AUTH_ACTION_TIMEOUT_MS),
    body: JSON.stringify(body),
  });
  return { response, payload: await readJson(response) };
}

function currentCallbackUrl(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  return `${window.location.origin}${window.location.pathname}${window.location.search}`;
}

function passwordResetRedirectUrl(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const locale = window.location.pathname.split('/').filter(Boolean)[0];
  const prefix = isSupportedLanguage(locale ?? '') ? `/${locale}` : '/en';
  return `${window.location.origin}${prefix}/auth/reset-password`;
}

function errorFromResponse(response: Response, payload: AuthPayload): AuthErrorLike | null {
  if (response.ok) return null;
  const normalized = normalizeError(payload.error ?? payload);
  if (normalized) return normalized;
  return {
    name: response.status >= 500 ? 'AuthUnavailable' : 'AuthError',
    message: response.statusText || 'Authentication request failed.',
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const enabled = isAuthEnabled();
  const [session, setSession] = useState<AppSession | null>(null);
  const [user, setUser] = useState<AppUser | null>(null);
  const [sessionStatus, setSessionStatus] = useState<AuthContextValue['sessionStatus']>(
    enabled ? 'checking' : 'resolved',
  );
  const inFlightRefreshRef = useRef<Promise<AuthSessionResponse | null> | null>(null);
  const sessionStatusRef = useRef<AuthContextValue['sessionStatus']>(sessionStatus);

  useEffect(() => {
    sessionStatusRef.current = sessionStatus;
  }, [sessionStatus]);

  const refreshSession = useCallback(async (): Promise<AuthSessionResponse | null> => {
    if (!enabled) {
      setSession(null);
      setUser(null);
      setSessionStatus('resolved');
      return { session: null, user: null };
    }

    if (inFlightRefreshRef.current) {
      return inFlightRefreshRef.current;
    }

    let promise: Promise<AuthSessionResponse | null> | null = null;
    promise = (async (): Promise<AuthSessionResponse | null> => {
      try {
        const outcome = await retryAsync(fetchSessionOnce, {
          attempts: 2,
          delayMs: () => SESSION_RETRY_DELAY_MS,
          shouldRetry: isTransientSessionError,
        });

        if (outcome.kind === 'unauthenticated') {
          setSession(null);
          setUser(null);
          setSessionStatus('resolved');
          return { session: null, user: null };
        }

        setSession(outcome.data.session);
        setUser(outcome.data.user);
        setSessionStatus('resolved');
        return outcome.data;
      } catch (error) {
        setSessionStatus('unavailable');
        const { status, errorType } = classifySessionError(error);
        const context = {
          feature: 'auth',
          operation: 'get-session',
          ...(status !== undefined ? { status } : {}),
          error_type: errorType,
        };
        reportFallback('sync-unavailable', context);
        reportSentryException(error, context);
        return null;
      } finally {
        if (inFlightRefreshRef.current === promise) {
          inFlightRefreshRef.current = null;
        }
      }
    })();

    inFlightRefreshRef.current = promise;
    return promise;
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const refresh = () => {
      if (active) void refreshSession();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      refresh();
    };
    const onOnline = () => {
      if (sessionStatusRef.current === 'unavailable') refresh();
    };

    queueMicrotask(refresh);
    window.addEventListener(AUTH_CHANGED_EVENT, refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      window.removeEventListener(AUTH_CHANGED_EVENT, refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [enabled, refreshSession]);

  const retrySession = useCallback(() => {
    void refreshSession();
  }, [refreshSession]);

  const value = useMemo<AuthContextValue>(() => {
    const unavailable = (): AuthResult => ({
      error: { name: 'AuthUnavailable', message: 'Authentication is temporarily unavailable.' },
    });

    return {
      enabled,
      loading: enabled && sessionStatus === 'checking',
      sessionStatus,
      retrySession,
      session,
      user,
      signUp: async (email, password, name) => {
        rememberProductOauth('password', false);
        const normalizedEmail = email.trim();
        const normalizedName = name === undefined ? 'Lunidex trainer' : normalizeDisplayName(name);
        if (!normalizedEmail) return { error: { name: 'ValidationError', message: 'Enter your email address.' } };
        if (!normalizedName) return { error: { name: 'ValidationError', message: 'Enter a display name containing visible characters.' } };
        if (!enabled) return unavailable();

        try {
          const { response, payload } = await postAuth('sign-up/email', {
            email: normalizedEmail,
            password,
            name: normalizedName,
            callbackURL: currentCallbackUrl(),
          });
          const error = errorFromResponse(response, payload);
          if (error) return { error };
          // A verified email is required before Better Auth creates a session.
          // Refresh state, but treat the successful signup as complete even
          // when no session exists yet; AuthModal will ask the user to check mail.
          await refreshSession();
          notifyAuthChanged();
          return { error: null };
        } catch (error) {
          return { error: normalizeError(error) };
        }
      },
      signIn: async (email, password) => {
        rememberProductOauth('password', false);
        const normalizedEmail = email.trim();
        if (!normalizedEmail) return { error: { name: 'ValidationError', message: 'Enter your email address.' } };
        if (!enabled) return unavailable();

        try {
          const { response, payload } = await postAuth('sign-in/email', {
            email: normalizedEmail,
            password,
            callbackURL: currentCallbackUrl(),
          });
          const error = errorFromResponse(response, payload);
          if (error) return { error };
          const refreshed = await refreshSession();
          notifyAuthChanged();
          return refreshed?.user
            ? { error: null }
            : { error: { name: 'AuthSessionUnavailable', message: 'The sign-in session could not be confirmed.' } };
        } catch (error) {
          return { error: normalizeError(error) };
        }
      },
      signInWithOAuth: async (provider) => {
        captureAuthPostHogEvent(POSTHOG_EVENTS.authOauthStarted, { method: provider, result: 'started' });
        if (!enabled) return unavailable();

        try {
          const { response, payload } = await postAuth('sign-in/social', {
            provider,
            callbackURL: currentCallbackUrl(),
          });
          const error = errorFromResponse(response, payload);
          if (!error && typeof payload.url === 'string' && typeof window !== 'undefined') {
            window.location.assign(payload.url);
          }
          captureAuthPostHogEvent(POSTHOG_EVENTS.authOauthStarted, {
            method: provider,
            result: error ? 'error' : 'redirect_started',
            ...(error ? { error_type: error.name } : {}),
          });
          return { error };
        } catch (error) {
          const normalized = normalizeError(error);
          captureAuthPostHogEvent(POSTHOG_EVENTS.authOauthStarted, {
            method: provider,
            result: 'error',
            error_type: normalized?.name ?? 'Error',
          });
          return { error: normalized };
        }
      },
      linkSocialAccount: async (provider) => {
        if (!user) {
          return { error: { name: 'AuthenticationRequired', message: 'Sign in before connecting a provider.' } };
        }
        if (!enabled) return unavailable();

        try {
          const { response, payload } = await postAuth('link-social', {
            provider,
            callbackURL: currentCallbackUrl(),
          });
          const error = errorFromResponse(response, payload);
          if (!error && typeof payload.url === 'string' && typeof window !== 'undefined') {
            window.location.assign(payload.url);
          }
          return { error };
        } catch (error) {
          return { error: normalizeError(error) };
        }
      },
      signOut: async () => {
        if (!enabled) return;
        const { response, payload } = await postAuth('sign-out', {});
        const error = errorFromResponse(response, payload);
        if (error) throw new Error(error.message);
        setSession(null);
        setUser(null);
        setSessionStatus('resolved');
        notifyAuthChanged();
      },
      resetPassword: async (email) => {
        const normalizedEmail = email.trim();
        if (!normalizedEmail) return { error: { name: 'ValidationError', message: 'Enter your email address.' } };
        if (!enabled) return unavailable();
        const redirectTo = passwordResetRedirectUrl();
        if (!redirectTo) return unavailable();

        try {
          const { response, payload } = await postAuth('request-password-reset', {
            email: normalizedEmail,
            redirectTo,
          });
          return { error: errorFromResponse(response, payload) };
        } catch (error) {
          return { error: normalizeError(error) };
        }
      },
      updatePassword: async (password, resetToken) => {
        if (!resetToken) return { error: { name: 'InvalidToken', message: 'The password reset link is invalid or expired.' } };
        if (!enabled) return unavailable();

        try {
          const { response, payload } = await postAuth('reset-password', {
            newPassword: password,
            token: resetToken,
          });
          const error = errorFromResponse(response, payload);
          if (!error) {
            setSession(null);
            setUser(null);
            notifyAuthChanged();
          }
          return { error };
        } catch (error) {
          return { error: normalizeError(error) };
        }
      },
    };
  }, [enabled, refreshSession, retrySession, session, sessionStatus, user]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an <AuthProvider>');
  return context;
}
