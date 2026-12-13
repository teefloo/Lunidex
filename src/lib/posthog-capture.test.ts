import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  hasConsent: vi.fn(() => false),
  isPostHogEnabled: vi.fn(() => true),
  capture: vi.fn(),
}));

vi.mock('./posthog-consent', () => ({
  hasGrantedProductMeasurementConsent: mocks.hasConsent,
}));
vi.mock('./posthog-client', () => ({
  isPostHogEnabled: mocks.isPostHogEnabled,
  capturePostHogEvent: mocks.capture,
}));

describe('lazy PostHog event capture', () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.hasConsent.mockReset().mockReturnValue(false);
    mocks.isPostHogEnabled.mockReset().mockReturnValue(true);
    mocks.capture.mockReset();
    process.env.NEXT_PUBLIC_POSTHOG_ENABLED = 'true';
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'test-token';
    vi.stubGlobal('window', {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.NEXT_PUBLIC_POSTHOG_ENABLED;
    delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
  });

  it('does not read consent or load analytics on the server', async () => {
    vi.stubGlobal('window', undefined);
    const { capturePostHogEvent } = await import('./posthog-capture');

    capturePostHogEvent('pokemon_search_submitted');

    expect(mocks.hasConsent).not.toHaveBeenCalled();
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it('does no consent or analytics work when PostHog is disabled', async () => {
    process.env.NEXT_PUBLIC_POSTHOG_ENABLED = 'false';
    mocks.hasConsent.mockReturnValue(true);
    const { capturePostHogEvent } = await import('./posthog-capture');

    capturePostHogEvent('pokemon_search_submitted');

    expect(mocks.hasConsent).not.toHaveBeenCalled();
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it('does not enqueue an event when consent was not granted at call time', async () => {
    const { capturePostHogEvent } = await import('./posthog-capture');

    capturePostHogEvent('pokemon_search_submitted');
    await Promise.resolve();

    expect(mocks.hasConsent).toHaveBeenCalledOnce();
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it('drops a pending event if consent is revoked while the lazy client loads', async () => {
    mocks.hasConsent.mockReturnValueOnce(true).mockReturnValueOnce(false);
    const { capturePostHogEvent } = await import('./posthog-capture');

    capturePostHogEvent('pokemon_search_submitted');
    await vi.waitFor(() => expect(mocks.hasConsent).toHaveBeenCalledTimes(2));

    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it('forwards every concurrent opted-in event to the existing sanitized pipeline', async () => {
    mocks.hasConsent.mockReturnValue(true);
    const { capturePostHogEvent } = await import('./posthog-capture');
    const first = { query_length_bucket: '4_8' };
    const second = { filter: 'type', action: 'clear' };

    capturePostHogEvent('pokemon_search_submitted', first);
    capturePostHogEvent('pokemon_filter_changed', second);
    await vi.waitFor(() => expect(mocks.capture).toHaveBeenCalledTimes(2));

    expect(mocks.hasConsent).toHaveBeenCalledTimes(4);
    expect(mocks.isPostHogEnabled).toHaveBeenCalledTimes(2);
    expect(mocks.capture).toHaveBeenNthCalledWith(1, 'pokemon_search_submitted', first);
    expect(mocks.capture).toHaveBeenNthCalledWith(2, 'pokemon_filter_changed', second);
  });
});
