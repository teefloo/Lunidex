import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  OG_SHARP_CONCURRENCY,
  configureOgSharpConcurrency,
  createSerialQueue,
  getEffectiveOgSharpConcurrency,
  runOgSharpTask,
} from './sharp-queue';

describe('createSerialQueue', () => {
  it('runs tasks strictly one at a time in FIFO order', async () => {
    const queue = createSerialQueue();
    let active = 0;
    let maxActive = 0;
    const order: string[] = [];

    const tasks = ['a', 'b', 'c', 'd'].map((id) =>
      queue.run(async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        order.push(`start:${id}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
        order.push(`end:${id}`);
        active -= 1;
        return id;
      }),
    );

    expect(queue.getPendingCount()).toBe(4);
    const results = await Promise.all(tasks);

    expect(results).toEqual(['a', 'b', 'c', 'd']);
    expect(maxActive).toBe(1);
    expect(queue.getPendingCount()).toBe(0);
    expect(order).toEqual([
      'start:a',
      'end:a',
      'start:b',
      'end:b',
      'start:c',
      'end:c',
      'start:d',
      'end:d',
    ]);
  });

  it('propagates errors without blocking subsequent queued tasks', async () => {
    const queue = createSerialQueue();
    const first = queue.run(async () => {
      throw new Error('boom');
    });
    const second = queue.run(async () => 'ok');

    await expect(first).rejects.toThrow('boom');
    await expect(second).resolves.toBe('ok');
    expect(queue.getPendingCount()).toBe(0);
  });
});

describe('OG sharp concurrency', () => {
  it('enforces sharp.concurrency(1) at import and before each queued task', async () => {
    expect(OG_SHARP_CONCURRENCY).toBe(1);
    expect(getEffectiveOgSharpConcurrency()).toBe(1);
    expect(sharp.concurrency()).toBe(1);

    sharp.concurrency(4);
    expect(sharp.concurrency()).toBe(4);

    const effectiveInsideTask = await runOgSharpTask(async () => sharp.concurrency());
    expect(effectiveInsideTask).toBe(1);
    expect(getEffectiveOgSharpConcurrency()).toBe(1);
    expect(configureOgSharpConcurrency()).toBe(1);
  });
});
