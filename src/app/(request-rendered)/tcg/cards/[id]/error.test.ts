import { isValidElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ routeErrorState: vi.fn() }));

vi.mock('@/components/layout/RouteErrorState', () => ({ default: mocks.routeErrorState }));

import TCGCardError from './error';

describe('TCG card route error boundary', () => {
  it('passes the server error and retry action to the localized route fallback', () => {
    const error = new Error('TCGdex temporarily unavailable');
    const reset = vi.fn();
    const output = TCGCardError({ error, reset });

    expect(isValidElement(output)).toBe(true);
    if (!isValidElement(output)) return;
    expect(output.type).toBe(mocks.routeErrorState);
    expect(output.props).toEqual({ error, reset });
  });
});
