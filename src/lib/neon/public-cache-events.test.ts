import { describe, expect, it, vi } from 'vitest';

describe('shared public cache invalidation bus', () => {
  it('delivers an invalidation across independently evaluated server module instances', async () => {
    vi.resetModules();
    const firstModule = await import('./public-cache-events');
    const received: string[] = [];
    const unsubscribe = firstModule.subscribeToPublicCacheInvalidations((family) => received.push(family));

    vi.resetModules();
    const secondModule = await import('./public-cache-events');
    secondModule.emitPublicCacheInvalidation('sealed_public_market');

    expect(received).toEqual(['sealed_public_market']);
    unsubscribe();
  });
});
