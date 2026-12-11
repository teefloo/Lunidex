// @vitest-environment jsdom

import { act, createElement, type ComponentProps, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  type SyncResult = { ok: true } | { ok: false; reason: 'too-large' | 'conflict' | 'session' | 'unavailable' };
  const storeState: {
    tcgCustomCollections: Array<{ id: string; name: string; description: string }>;
    createTCGCustomCollection: (name: string, description?: string) => string;
    editTCGCustomCollection: (id: string, name: string, description?: string) => boolean;
  } = {
    tcgCustomCollections: [],
    createTCGCustomCollection: () => '',
    editTCGCustomCollection: () => false,
  };
  let nextId = 0;
  const createCollection = vi.fn((name: string, description = '') => {
    const id = `binder-${++nextId}`;
    storeState.tcgCustomCollections.push({ id, name, description });
    return id;
  });
  const editCollection = vi.fn((id: string, name: string, description = '') => {
    const collection = storeState.tcgCustomCollections.find((entry) => entry.id === id);
    if (!collection) return false;
    collection.name = name;
    collection.description = description;
    return true;
  });
  storeState.createTCGCustomCollection = createCollection;
  storeState.editTCGCustomCollection = editCollection;

  return {
    auth: {
      enabled: true,
      loading: false,
      sessionStatus: 'resolved' as 'checking' | 'resolved' | 'unavailable',
      user: null as null | { id: string },
      retrySession: vi.fn(),
    },
    storeState,
    createCollection,
    editCollection,
    waitForSyncChange: vi.fn(async (): Promise<SyncResult> => ({ ok: true })),
    syncResult: { ok: true } as SyncResult,
    resetStore: () => {
      nextId = 0;
      storeState.tcgCustomCollections.length = 0;
    },
  };
});

vi.mock('@/lib/neon/AuthProvider', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/store/primedex', () => ({
  usePrimeDexStore: Object.assign(
    (selector: (state: typeof mocks.storeState) => unknown) => selector(mocks.storeState),
    { getState: () => mocks.storeState },
  ),
}));
vi.mock('@/lib/sync-confirmation', () => ({ waitForSyncChange: mocks.waitForSyncChange }));
vi.mock('@/lib/supabase/sync-state', () => ({ pickSyncState: () => ({}) }));
vi.mock('lucide-react', () => ({ Loader2: () => null }));
vi.mock('@/components/ui/dialog', async () => {
  const React = await import('react');
  return {
    Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) => open
      ? React.createElement(React.Fragment, null, children)
      : null,
    DialogContent: ({ children, ...props }: ComponentProps<'div'>) => React.createElement('section', { role: 'dialog', ...props }, children),
    DialogDescription: ({ children, ...props }: ComponentProps<'p'>) => React.createElement('p', props, children),
    DialogFooter: ({ children, ...props }: ComponentProps<'div'>) => React.createElement('div', props, children),
    DialogHeader: ({ children, ...props }: ComponentProps<'div'>) => React.createElement('div', props, children),
    DialogTitle: ({ children, ...props }: ComponentProps<'h2'>) => React.createElement('h2', props, children),
  };
});

import { TCGCustomCollectionFormDialog } from './TCGCustomCollectionFormDialog';
import { onSyncAccessRequired, onSyncAccessRetry, setSyncAccessStatus } from '@/store/sync-access';

function setValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const prototype = element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('TCGCustomCollectionFormDialog access prerequisite', () => {
  let container: HTMLDivElement;
  let root: Root;
  const onOpenChange = vi.fn();
  const onSaved = vi.fn();

  const render = async () => act(async () => root.render(createElement(TCGCustomCollectionFormDialog, {
    open: true,
    onOpenChange,
    onSaved,
  })));

  const change = async (selector: string, value: string) => {
    const element = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
    expect(element).not.toBeNull();
    await act(async () => setValue(element!, value));
  };

  const submit = async () => act(async () => {
    container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const syncResult = mocks.waitForSyncChange.mock.results.at(-1)?.value;
    if (syncResult instanceof Promise) await syncResult;
  });

  const clickButton = async (label: string) => {
    const button = Array.from(container.querySelectorAll('button')).find((candidate) => candidate.textContent === label);
    expect(button).toBeInstanceOf(HTMLButtonElement);
    await act(async () => (button as HTMLButtonElement).click());
  };

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    mocks.resetStore();
    mocks.auth.enabled = true;
    mocks.auth.loading = false;
    mocks.auth.sessionStatus = 'resolved';
    mocks.auth.user = null;
    mocks.syncResult = { ok: true };
    mocks.waitForSyncChange.mockImplementation(async () => mocks.syncResult);
    setSyncAccessStatus('unauthenticated');
    onOpenChange.mockReset();
    onSaved.mockReset();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    setSyncAccessStatus('checking');
  });

  it('shows the account prerequisite before entry and resumes a preserved guest draft after sync is ready', async () => {
    await render();

    const notice = container.querySelector('[role="status"]')!;
    const nameInput = container.querySelector<HTMLInputElement>('#custom-collection-name')!;
    expect(notice.textContent).toContain('tcg.custom_collections.account_required');
    expect(Boolean(notice.compareDocumentPosition(nameInput) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(nameInput.getAttribute('aria-invalid')).toBe('false');
    expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);

    await change('#custom-collection-name', 'Trade binder');
    await change('#custom-collection-description', 'Cards to trade this month');
    await submit();
    expect(mocks.createCollection).not.toHaveBeenCalled();
    expect(mocks.waitForSyncChange).not.toHaveBeenCalled();
    const prompt = vi.fn();
    const unsubscribe = onSyncAccessRequired(prompt);
    try {
      await clickButton('tcg.custom_collections.account_sign_in');
      expect(prompt).toHaveBeenCalledOnce();
      expect(container.querySelector<HTMLInputElement>('#custom-collection-name')?.value).toBe('Trade binder');
      expect(container.querySelector<HTMLTextAreaElement>('#custom-collection-description')?.value).toBe('Cards to trade this month');

      mocks.auth.user = { id: 'collector-1' };
      await act(async () => setSyncAccessStatus('ready'));
      await render();
      expect(container.querySelector('[role="status"]')).toBeNull();
      expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
      await clickButton('tcg.custom_collections.save');

      expect(mocks.createCollection).toHaveBeenCalledOnce();
      expect(mocks.createCollection).toHaveBeenCalledWith('Trade binder', 'Cards to trade this month');
      expect(onSaved).toHaveBeenCalledWith('binder-1');
      expect(onOpenChange).toHaveBeenCalledWith(false);
    } finally {
      unsubscribe();
    }
  });

  it('keeps session errors off the name field and reuses a saved draft when sync recovers', async () => {
    mocks.auth.user = { id: 'collector-1' };
    setSyncAccessStatus('ready');
    mocks.syncResult = { ok: false, reason: 'session' };
    await render();
    await change('#custom-collection-name', 'Wishlist goals');
    await change('#custom-collection-description', 'Cards for the next set');
    await submit();

    expect(mocks.createCollection).toHaveBeenCalledOnce();
    expect(mocks.waitForSyncChange).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('common.sync_session');
    expect(container.querySelector<HTMLInputElement>('#custom-collection-name')?.getAttribute('aria-invalid')).toBe('false');
    expect(container.querySelector<HTMLInputElement>('#custom-collection-name')?.value).toBe('Wishlist goals');
    expect(mocks.createCollection).toHaveBeenCalledOnce();

    mocks.auth.user = null;
    await act(async () => setSyncAccessStatus('unauthenticated'));
    await render();
    expect(container.querySelector<HTMLInputElement>('#custom-collection-name')?.value).toBe('Wishlist goals');
    expect(container.querySelector<HTMLTextAreaElement>('#custom-collection-description')?.value).toBe('Cards for the next set');
    expect(container.querySelector<HTMLInputElement>('#custom-collection-name')?.getAttribute('aria-invalid')).toBe('false');

    const prompt = vi.fn();
    const unsubscribe = onSyncAccessRequired(prompt);
    try {
      await clickButton('tcg.custom_collections.account_sign_in');
      expect(prompt).toHaveBeenCalledOnce();
      mocks.auth.user = { id: 'collector-1' };
      mocks.syncResult = { ok: true };
      await act(async () => setSyncAccessStatus('ready'));
      await render();
      await clickButton('tcg.custom_collections.save');

      expect(mocks.createCollection).toHaveBeenCalledOnce();
      expect(mocks.editCollection).toHaveBeenCalledOnce();
      expect(mocks.editCollection).toHaveBeenCalledWith('binder-1', 'Wishlist goals', 'Cards for the next set');
      expect(onSaved).toHaveBeenCalledWith('binder-1');
    } finally {
      unsubscribe();
    }
  });

  it('marks only a genuinely invalid binder name as invalid', async () => {
    mocks.auth.user = { id: 'collector-1' };
    setSyncAccessStatus('ready');
    await render();
    await change('#custom-collection-name', '   ');
    await submit();

    const nameInput = container.querySelector<HTMLInputElement>('#custom-collection-name');
    expect(nameInput?.getAttribute('aria-invalid')).toBe('true');
    expect(nameInput?.getAttribute('aria-describedby')).toBe('custom-collection-name-error');
    expect(container.querySelector('#custom-collection-name-error')?.textContent).toBe('tcg.custom_collections.invalid_name');
    expect(mocks.createCollection).not.toHaveBeenCalled();
  });

  it('offers the session retry outside name validation', async () => {
    mocks.auth.sessionStatus = 'unavailable';
    await render();

    expect(container.querySelector('[role="status"]')?.textContent).toContain('tcg.custom_collections.account_session_unavailable');
    expect(container.querySelector<HTMLInputElement>('#custom-collection-name')?.getAttribute('aria-invalid')).toBe('false');
    await clickButton('tcg.custom_collections.account_retry_session');
    expect(mocks.auth.retrySession).toHaveBeenCalledOnce();
  });

  it('offers the sync retry outside name validation', async () => {
    mocks.auth.user = { id: 'collector-1' };
    setSyncAccessStatus('unavailable');
    const retry = vi.fn();
    const unsubscribe = onSyncAccessRetry(retry);
    try {
      await render();

      expect(container.querySelector('[role="status"]')?.textContent).toContain('tcg.custom_collections.account_sync_unavailable');
      expect(container.querySelector<HTMLInputElement>('#custom-collection-name')?.getAttribute('aria-invalid')).toBe('false');
      await clickButton('tcg.custom_collections.account_retry_sync');
      expect(retry).toHaveBeenCalledOnce();
    } finally {
      unsubscribe();
    }
  });

  it('explains unavailable sync without offering a sign-in path when auth is not configured', async () => {
    mocks.auth.enabled = false;
    await render();

    expect(container.querySelector('[role="status"]')?.textContent).toContain('tcg.custom_collections.account_sync_unconfigured');
    expect(Array.from(container.querySelectorAll('button')).some((button) => button.textContent === 'tcg.custom_collections.account_sign_in')).toBe(false);
    expect(container.querySelector<HTMLInputElement>('#custom-collection-name')?.disabled).toBe(true);
    expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  });
});
