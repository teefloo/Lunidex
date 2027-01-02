import sharp from 'sharp';

export const OG_SHARP_CONCURRENCY = 1;

export interface SerialQueue {
  run<T>(task: () => Promise<T>): Promise<T>;
  getPendingCount(): number;
}

export function createSerialQueue(): SerialQueue {
  let tail: Promise<void> = Promise.resolve();
  let pendingCount = 0;

  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      pendingCount += 1;
      const result = tail.then(task);
      tail = result.then(
        () => {
          pendingCount -= 1;
        },
        () => {
          pendingCount -= 1;
        },
      );
      return result;
    },
    getPendingCount() {
      return pendingCount;
    },
  };
}

export function configureOgSharpConcurrency(): number {
  sharp.concurrency(OG_SHARP_CONCURRENCY);
  return sharp.concurrency();
}

export function getEffectiveOgSharpConcurrency(): number {
  return sharp.concurrency();
}

configureOgSharpConcurrency();

const ogSharpQueue = createSerialQueue();

/** Serialize Sharp/libvips calls across concurrent OG image requests (max 1 in flight). */
export function runOgSharpTask<T>(task: () => Promise<T>): Promise<T> {
  return ogSharpQueue.run(() => {
    configureOgSharpConcurrency();
    return task();
  });
}
