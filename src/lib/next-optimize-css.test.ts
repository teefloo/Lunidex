import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const nextPostProcess = require('next/dist/server/post-process') as {
  postProcessHTML: (
    content: string,
    renderOptions: { optimizeCss: boolean; distDir: string; assetPrefix: string },
  ) => Promise<string>;
};

describe('Next CSS post-processing runtime', () => {
  it('resolves the configured optimizer when optimizeCss is enabled', async () => {
    const html = '<!doctype html><html><head></head><body><main>rendered</main></body></html>';

    await expect(nextPostProcess.postProcessHTML(html, {
      optimizeCss: true,
      distDir: `${process.cwd()}/.next`,
      assetPrefix: '',
    })).resolves.toContain('<main>rendered</main>');
  });
});
