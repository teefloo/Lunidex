// @vitest-environment jsdom

import { act, createElement, useState, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  action: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock('@/lib/i18n', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key }),
}));
vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn(), success: mocks.toastSuccess } }));
vi.mock('@/lib/posthog-client', () => ({ capturePostHogEvent: vi.fn() }));
vi.mock('@/components/ui/LunidexLogo', () => ({ default: () => null }));
vi.mock('@/components/ui/button', () => ({
  Button: (props: ComponentProps<'button'>) => createElement('button', props),
}));
vi.mock('@/components/ui/input', () => ({
  Input: (props: ComponentProps<'input'>) => createElement('input', props),
}));

import { AuthProvider, useAuth } from '@/lib/auth/AuthProvider';
import AuthModal from './AuthModal';

function ModalOwner({ initialMode }: { initialMode: 'signin' | 'signup' }) {
  const [open, setOpen] = useState(false);
  return createElement('div', null,
    createElement('button', { onClick: () => setOpen(true) }, 'Open auth'),
    open ? createElement(AuthModal, { open, onOpenChange: setOpen, initialMode }) : null,
  );
}

function AuthStateProbe() {
  const { user, session } = useAuth();
  return createElement('output', { 'data-testid': 'auth-state' }, user && session ? 'authenticated' : 'anonymous');
}

function fillAutofillField(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function jsonResponse(payload: unknown, status = 200): Response {
  return Response.json(payload, { status });
}

describe('AuthModal with same-origin Better Auth requests', () => {
  let container: HTMLDivElement;
  let root: Root;
  let signedIn = false;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubEnv('NEXT_PUBLIC_BETTER_AUTH_ENABLED', 'true');
    signedIn = false;
    mocks.action.mockReset();
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/auth/get-session') {
        return jsonResponse(signedIn ? {
          session: { expiresAt: '2027-01-01T00:00:00.000Z' },
          user: { id: 'qa-user', email: 'qa@lunidex.invalid', name: 'QA trainer' },
        } : null);
      }
      return mocks.action(url, init);
    });
    vi.stubGlobal('fetch', fetchMock);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it.each(['signin', 'signup'] as const)('keeps the %s form mounted while its endpoint request is pending', async (initialMode) => {
    let finishRequest!: (result: Response) => void;
    const request = new Promise<Response>((resolve) => { finishRequest = resolve; });
    mocks.action.mockReturnValue(request);
    await act(async () => root.render(createElement(AuthProvider, null, createElement(ModalOwner, { initialMode }))));
    await act(async () => container.querySelector('button')?.click());

    const dialog = document.querySelector('[role="dialog"]');
    const email = dialog?.querySelector<HTMLInputElement>('input[type="email"]');
    const password = dialog?.querySelector<HTMLInputElement>('input[type="password"]');
    expect(email).toBeTruthy();
    expect(password).toBeTruthy();
    await act(async () => {
      fillAutofillField(email!, 'qa@lunidex.invalid');
      fillAutofillField(password!, 'synthetic-only-password');
      const name = dialog?.querySelector<HTMLInputElement>('input[autocomplete="name"]');
      if (name) fillAutofillField(name, 'QA trainer');
      dialog?.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    const actionPath = initialMode === 'signin' ? '/api/auth/sign-in/email' : '/api/auth/sign-up/email';
    expect(fetchMock).toHaveBeenCalledWith(actionPath, expect.objectContaining({ method: 'POST', credentials: 'same-origin' }));
    const dialogWhilePending = document.querySelector('[role="dialog"]');
    await act(async () => finishRequest(jsonResponse({ message: 'Synthetic test rejection' }, 400)));
    expect(dialogWhilePending).toBe(dialog);
    expect(document.querySelector('[role="dialog"]')).toBe(dialog);
    expect(email?.value).toBe('qa@lunidex.invalid');
    expect(password?.value).toBe('synthetic-only-password');
    expect(dialog?.querySelector('[role="alert"]')?.textContent).toBe('Something went wrong. Please try again.');
  });

  it('keeps the form open after requesting a password reset', async () => {
    mocks.action.mockResolvedValue(jsonResponse({ status: true }));
    await act(async () => root.render(createElement(AuthProvider, null, createElement(ModalOwner, { initialMode: 'signin' }))));
    await act(async () => container.querySelector('button')?.click());
    const dialog = document.querySelector('[role="dialog"]');
    const email = dialog?.querySelector<HTMLInputElement>('input[type="email"]');
    await act(async () => fillAutofillField(email!, 'qa@lunidex.invalid'));
    const reset = Array.from(dialog?.querySelectorAll('button') ?? []).find(button => button.textContent === 'Forgot password?');
    await act(async () => reset?.click());
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/request-password-reset', expect.objectContaining({ method: 'POST' }));
    expect(document.querySelector('[role="dialog"]')).toBe(dialog);
    expect(email?.value).toBe('qa@lunidex.invalid');
  });

  it.each(['signin', 'signup'] as const)('closes after a successful first %s request when a session is confirmed', async (initialMode) => {
    mocks.action.mockImplementation(async () => {
      signedIn = true;
      return jsonResponse({ status: true });
    });
    await act(async () => root.render(createElement(AuthProvider, null, createElement(ModalOwner, { initialMode }))));
    await act(async () => container.querySelector('button')?.click());
    const dialog = document.querySelector('[role="dialog"]');
    await act(async () => {
      fillAutofillField(dialog!.querySelector<HTMLInputElement>('input[type="email"]')!, 'qa@lunidex.invalid');
      fillAutofillField(dialog!.querySelector<HTMLInputElement>('input[type="password"]')!, 'synthetic-only-password');
      const name = dialog?.querySelector<HTMLInputElement>('input[autocomplete="name"]');
      if (name) fillAutofillField(name, 'QA trainer');
      dialog?.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await act(async () => Promise.resolve());
    expect(fetchMock).toHaveBeenCalledWith(
      initialMode === 'signin' ? '/api/auth/sign-in/email' : '/api/auth/sign-up/email',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('finishes signup without creating an authenticated state when the verification email is pending', async () => {
    mocks.action.mockResolvedValue(jsonResponse({
      token: null,
      user: { id: 'new-user', email: 'qa@lunidex.invalid', name: 'QA trainer' },
    }));
    await act(async () => root.render(createElement(
      AuthProvider,
      null,
      createElement(ModalOwner, { initialMode: 'signup' }),
      createElement(AuthStateProbe),
    )));
    await act(async () => container.querySelector('button')?.click());

    const dialog = document.querySelector('[role="dialog"]');
    await act(async () => {
      fillAutofillField(dialog!.querySelector<HTMLInputElement>('input[type="email"]')!, 'qa@lunidex.invalid');
      fillAutofillField(dialog!.querySelector<HTMLInputElement>('input[type="password"]')!, 'synthetic-only-password');
      const name = dialog?.querySelector<HTMLInputElement>('input[autocomplete="name"]');
      if (name) fillAutofillField(name, 'QA trainer');
      dialog?.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(fetchMock).toHaveBeenCalledWith('/api/auth/sign-up/email', expect.objectContaining({ method: 'POST' }));
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Account created — check your inbox to confirm your email.');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector('[data-testid="auth-state"]')?.textContent).toBe('anonymous');
  });
});
