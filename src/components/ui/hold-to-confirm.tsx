'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import type { VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';
import { buttonVariants } from './button-variants';

export type HoldToConfirmState = 'idle' | 'holding' | 'confirmed';

export interface HoldToConfirmControllerOptions {
  durationMs: number;
  disabled?: boolean;
  onConfirm: () => void | Promise<void>;
  onStateChange: (state: HoldToConfirmState) => void;
}

export interface HoldToConfirmController {
  start: () => void;
  cancel: () => void;
  handlePointerDown: (button: number) => void;
  handleKeyDown: (key: string, repeat?: boolean) => boolean;
  handleKeyUp: (key: string) => void;
  getState: () => HoldToConfirmState;
  dispose: () => void;
}

export function isHoldActivationKey(key: string): boolean {
  return key === ' ' || key === 'Enter';
}

export function createHoldToConfirmController({
  durationMs,
  disabled = false,
  onConfirm,
  onStateChange,
}: HoldToConfirmControllerOptions): HoldToConfirmController {
  let state: HoldToConfirmState = 'idle';
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const setState = (next: HoldToConfirmState) => {
    if (state === next) return;
    state = next;
    onStateChange(next);
  };

  const clearTimer = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  };

  const start = () => {
    if (disabled || state === 'holding') return;
    clearTimer();
    setState('holding');
    timerId = setTimeout(() => {
      timerId = null;
      setState('confirmed');
      void onConfirm();
    }, Math.max(0, durationMs));
  };

  const cancel = () => {
    clearTimer();
    if (state === 'holding') {
      setState('idle');
    }
  };

  const handlePointerDown = (button: number) => {
    if (button !== 0 || disabled) return;
    start();
  };

  const handleKeyDown = (key: string, repeat = false): boolean => {
    if (repeat) return false;
    if (key === 'Escape') {
      cancel();
      return true;
    }
    if (!disabled && isHoldActivationKey(key)) {
      start();
      return true;
    }
    return false;
  };

  const handleKeyUp = (key: string) => {
    if (isHoldActivationKey(key)) {
      cancel();
    }
  };

  const dispose = () => {
    clearTimer();
  };

  return {
    start,
    cancel,
    handlePointerDown,
    handleKeyDown,
    handleKeyUp,
    getState: () => state,
    dispose,
  };
}

export interface HoldToConfirmProps {
  onConfirm: () => void | Promise<void>;
  durationMs?: number;
  disabled?: boolean;
  variant?: VariantProps<typeof buttonVariants>['variant'];
  size?: VariantProps<typeof buttonVariants>['size'];
  className?: string;
  label: string;
  holdingLabel: string;
  confirmedLabel?: string;
  children?: ReactNode;
}

export function HoldToConfirm({
  onConfirm,
  durationMs = 1200,
  disabled = false,
  variant = 'destructive',
  size = 'default',
  className,
  label,
  holdingLabel,
  confirmedLabel,
  children,
}: HoldToConfirmProps) {
  const [state, setState] = useState<HoldToConfirmState>('idle');
  const [announcement, setAnnouncement] = useState('');
  const onConfirmRef = useRef(onConfirm);
  const labelsRef = useRef({ label, holdingLabel, confirmedLabel });
  const controllerRef = useRef<HoldToConfirmController | null>(null);

  useEffect(() => {
    onConfirmRef.current = onConfirm;
  }, [onConfirm]);

  useEffect(() => {
    labelsRef.current = { label, holdingLabel, confirmedLabel };
  }, [label, holdingLabel, confirmedLabel]);

  const handleStateChange = useCallback((next: HoldToConfirmState) => {
    setState(next);
    if (next === 'holding') {
      setAnnouncement(labelsRef.current.holdingLabel);
    } else if (next === 'confirmed') {
      setAnnouncement(labelsRef.current.confirmedLabel ?? labelsRef.current.label);
    } else {
      setAnnouncement('');
    }
  }, []);

  useEffect(() => {
    const controller = createHoldToConfirmController({
      durationMs,
      disabled,
      onConfirm: () => onConfirmRef.current(),
      onStateChange: handleStateChange,
    });
    controllerRef.current = controller;

    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, [disabled, durationMs, handleStateChange]);

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    controllerRef.current?.handlePointerDown(event.button);
  };

  const handleCancel = () => {
    controllerRef.current?.cancel();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (controllerRef.current?.handleKeyDown(event.key, event.repeat)) {
      if (isHoldActivationKey(event.key)) {
        event.preventDefault();
      }
    }
  };

  const handleKeyUp = (event: KeyboardEvent<HTMLButtonElement>) => {
    controllerRef.current?.handleKeyUp(event.key);
  };

  const activeLabel =
    state === 'holding'
      ? holdingLabel
      : state === 'confirmed'
        ? (confirmedLabel ?? label)
        : label;

  const progressScale = state === 'idle' ? 0 : 1;

  return (
    <button
      type="button"
      data-slot="hold-to-confirm"
      data-state={state}
      disabled={disabled}
      aria-label={activeLabel}
      onPointerDown={handlePointerDown}
      onPointerUp={handleCancel}
      onPointerLeave={handleCancel}
      onPointerCancel={handleCancel}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onBlur={handleCancel}
      className={cn(
        buttonVariants({ variant, size }),
        'relative min-h-11 overflow-hidden select-none',
        className,
      )}
    >
      <span
        aria-hidden="true"
        data-slot="hold-to-confirm-progress"
        className={cn(
          'pointer-events-none absolute inset-0 origin-left bg-current/20 motion-reduce:transition-none',
          state === 'holding' ? 'transition-transform ease-linear' : 'transition-transform duration-150 ease-out',
        )}
        style={{
          transform: `scaleX(${progressScale})`,
          transitionDuration: state === 'holding' ? `${Math.max(0, durationMs)}ms` : undefined,
        }}
      />
      <span className="relative z-10 inline-flex items-center gap-2">
        {children ?? activeLabel}
      </span>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>
    </button>
  );
}
