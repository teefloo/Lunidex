'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getPendingTCGDemoTransfer, savePendingTCGDemoTransfer } from '@/lib/tcg-demo-transfer';

export interface TCGDemoOwnership {
  ownedIds: ReadonlySet<string>;
  toggleOwned: (cardId: string) => void;
}

const EMPTY_IDS: ReadonlySet<string> = new Set();

/** Ephemeral album state. Changing set/language or authenticating discards it. */
export function useTCGDemoOwnership(scope: string | null): TCGDemoOwnership | undefined {
  const [state, setState] = useState({ scope, ownedIds: EMPTY_IDS });
  const restoredScopeRef = useRef<string | null>(null);
  if (state.scope !== scope) setState({ scope, ownedIds: EMPTY_IDS });

  useEffect(() => {
    if (scope === null) {
      restoredScopeRef.current = null;
      return;
    }

    if (restoredScopeRef.current !== scope) {
      restoredScopeRef.current = scope;
      const pending = getPendingTCGDemoTransfer(scope);
      // Restore sessionStorage after hydration so the server and first client render match.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (pending) setState({ scope, ownedIds: new Set(pending.cardIds) });
      return;
    }

    if (getPendingTCGDemoTransfer(scope)) {
      // Once a visitor has asked to save this demo, keep later edits in the
      // same scoped transfer snapshot so a dismissed or redirected sign-in
      // never restores stale progress.
      savePendingTCGDemoTransfer(scope, [...state.ownedIds]);
    }
  }, [scope, state]);

  const toggleOwned = useCallback((cardId: string) => {
    if (scope === null) return;
    setState((previous) => {
      const ownedIds = new Set(previous.scope === scope ? previous.ownedIds : EMPTY_IDS);
      if (ownedIds.has(cardId)) ownedIds.delete(cardId);
      else ownedIds.add(cardId);
      return { scope, ownedIds };
    });
  }, [scope]);

  return useMemo(() => scope === null ? undefined : {
    ownedIds: state.scope === scope ? state.ownedIds : EMPTY_IDS,
    toggleOwned,
  }, [scope, state, toggleOwned]);
}
