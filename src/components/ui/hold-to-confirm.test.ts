import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  HoldToConfirm,
  createHoldToConfirmController,
  type HoldToConfirmState,
} from './hold-to-confirm';

describe('HoldToConfirm', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders accessible idle markup with polite live region and touch-friendly height', () => {
    const markup = renderToStaticMarkup(
      createElement(HoldToConfirm, {
        onConfirm: () => {},
        label: 'Hold to delete',
        holdingLabel: 'Keep holding to delete',
        confirmedLabel: 'Deleted',
      }),
    );

    expect(markup).toContain('type="button"');
    expect(markup).toContain('data-state="idle"');
    expect(markup).toContain('aria-label="Hold to delete"');
    expect(markup).toContain('aria-live="polite"');
    expect(markup).toContain('sr-only');
    expect(markup).toContain('min-h-11');
    expect(markup).toContain('motion-reduce:transition-none');
  });

  it('completes confirmation after holding for the full duration', () => {
    const onConfirm = vi.fn();
    const states: HoldToConfirmState[] = [];
    const controller = createHoldToConfirmController({
      durationMs: 1200,
      onConfirm,
      onStateChange: (next) => states.push(next),
    });

    controller.handlePointerDown(0);
    expect(controller.getState()).toBe('holding');
    expect(onConfirm).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1199);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(controller.getState()).toBe('holding');

    vi.advanceTimersByTime(1);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(controller.getState()).toBe('confirmed');
    expect(states).toEqual(['holding', 'confirmed']);

    controller.dispose();
  });

  it('cancels cleanly when pointer is released early', () => {
    const onConfirm = vi.fn();
    const states: HoldToConfirmState[] = [];
    const controller = createHoldToConfirmController({
      durationMs: 1200,
      onConfirm,
      onStateChange: (next) => states.push(next),
    });

    controller.handlePointerDown(0);
    vi.advanceTimersByTime(600);
    controller.cancel();

    expect(controller.getState()).toBe('idle');
    vi.advanceTimersByTime(2000);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(states).toEqual(['holding', 'idle']);

    controller.dispose();
  });

  it('cancels cleanly when Escape is pressed during hold', () => {
    const onConfirm = vi.fn();
    const controller = createHoldToConfirmController({
      durationMs: 1000,
      onConfirm,
      onStateChange: () => {},
    });

    controller.handleKeyDown('Enter');
    expect(controller.getState()).toBe('holding');

    vi.advanceTimersByTime(400);
    controller.handleKeyDown('Escape');
    expect(controller.getState()).toBe('idle');

    vi.advanceTimersByTime(1000);
    expect(onConfirm).not.toHaveBeenCalled();

    controller.dispose();
  });

  it('supports keyboard Space and Enter holds while ignoring repeat events', () => {
    const onConfirm = vi.fn();
    const controller = createHoldToConfirmController({
      durationMs: 800,
      onConfirm,
      onStateChange: () => {},
    });

    // Ignored repeat event
    expect(controller.handleKeyDown(' ', true)).toBe(false);
    expect(controller.getState()).toBe('idle');

    // Space hold + early release
    expect(controller.handleKeyDown(' ', false)).toBe(true);
    expect(controller.getState()).toBe('holding');
    vi.advanceTimersByTime(300);
    controller.handleKeyUp(' ');
    expect(controller.getState()).toBe('idle');
    expect(onConfirm).not.toHaveBeenCalled();

    // Enter hold to completion
    expect(controller.handleKeyDown('Enter', false)).toBe(true);
    vi.advanceTimersByTime(800);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(controller.getState()).toBe('confirmed');

    controller.dispose();
  });

  it('ignores non-primary pointer buttons and disabled state', () => {
    const onConfirm = vi.fn();
    const activeController = createHoldToConfirmController({
      durationMs: 500,
      onConfirm,
      onStateChange: () => {},
    });

    activeController.handlePointerDown(2);
    expect(activeController.getState()).toBe('idle');
    activeController.dispose();

    const disabledController = createHoldToConfirmController({
      durationMs: 500,
      disabled: true,
      onConfirm,
      onStateChange: () => {},
    });

    disabledController.handlePointerDown(0);
    disabledController.handleKeyDown('Enter');
    disabledController.handleKeyDown(' ');
    vi.advanceTimersByTime(1000);

    expect(disabledController.getState()).toBe('idle');
    expect(onConfirm).not.toHaveBeenCalled();
    disabledController.dispose();
  });
});
